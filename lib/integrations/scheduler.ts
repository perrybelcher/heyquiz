import { createHash, timingSafeEqual } from "node:crypto";
import { ConflictError, readRecord, writeRecord } from "../records";
interface SchedulerConfig {
  enabled: boolean;
  tokenHash: string;
  cadence: string;
}
export async function schedulerSettings() {
  const row = await readRecord<SchedulerConfig>(
    "meta",
    "integration-worker-auth",
  );
  if (
    row?.owner_id === "system" &&
    row.payload.enabled &&
    /^[a-f0-9]{64}$/.test(row.payload.tokenHash)
  )
    return row.payload;
  return null;
}
type Heartbeat = {
  startedAt?: number;
  succeededAt?: number;
  failedAt?: number;
};
const heartbeatId = "integration-worker-heartbeat";

// Only the authenticated worker endpoint reports activity. Concurrent invocations
// merge timestamps without replacing a newer signal or storing any lead details.
export async function recordWorkerRun(stage: keyof Heartbeat) {
  const now = Date.now();
  for (let attempt = 0; ; attempt++) {
    const row = await readRecord<Heartbeat>("meta", heartbeatId);
    if ((row?.payload[stage] ?? 0) >= now) return;
    try {
      await writeRecord("meta", heartbeatId, "system", {
        ...row?.payload, [stage]: now,
      }, row?.version ?? 0);
      return;
    } catch (error) {
      if (!(error instanceof ConflictError) || attempt >= 2) throw error;
    }
  }
}

export async function schedulerStatus(now = Date.now()) {
  const [database, row] = await Promise.all([
    schedulerSettings(), readRecord<Heartbeat>("meta", heartbeatId),
  ]);
  const configured = Boolean(database || (process.env.CRON_SECRET?.length || 0) >= 32);
  // A shared secret enables authentication. It provides no evidence of a schedule.
  const cadence = !configured ? "none" : database?.cadence === "minute" ? "minute"
    : database?.cadence === "daily" ? "daily" : "unknown";
  const { startedAt = 0, succeededAt = 0, failedAt = 0 } = row?.owner_id === "system" ? row.payload : {};
  const grace = cadence === "minute" ? 5 * 60000 : cadence === "daily" ? 26 * 3600000 : null;
  const health = !configured ? "unconfigured"
    : startedAt > Math.max(succeededAt, failedAt) && now - startedAt > 120000 ? "interrupted"
    : failedAt > succeededAt ? "failed"
    : !succeededAt ? "unverified"
    : grace === null ? "unknown"
    : now - succeededAt > grace ? "overdue" : "recent";
  return { configured, cadence, health, lastSuccessAt: succeededAt || null };
}
export async function authorizeScheduler(header: string | null) {
  const match = /^Bearer ([^\s]{32,512})$/.exec(header || "");
  if (!match) return false;
  const digest = createHash("sha256").update(match[1]).digest();
  const env = process.env.CRON_SECRET;
  if (
    env &&
    env.length >= 32 &&
    timingSafeEqual(digest, createHash("sha256").update(env).digest())
  )
    return true;
  const db = await schedulerSettings();
  return Boolean(
    db && timingSafeEqual(digest, Buffer.from(db.tokenHash, "hex")),
  );
}
