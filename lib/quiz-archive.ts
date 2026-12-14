import fs from "node:fs/promises";
import path from "node:path";
import { HttpError } from "./errors";
import { cloudEnabled, dataDirectory, readRecord, recordPage, recordPages, removeRecord, supabaseFetch, writeRecord } from "./records";
import { revokeFormResultReports } from "./result-reports";
import { deleteSubmission } from "./storage";
import type { FormSchemaType } from "./schema";
import type { Upload } from "@/app/api/media/route";

async function source(id: string, owner: string) {
  const row = await readRecord<FormSchemaType>("forms", id);
  if (!row || row.owner_id !== owner || row.payload.id !== id) throw new HttpError(404, "Quiz not found.");
  return row;
}

export async function archiveQuiz(id: string, owner: string, restore: boolean, revision?: number) {
  const row = await source(id, owner);
  if (row.payload.deletionStartedAt) throw new HttpError(409, "Deletion has started. Finish deleting this quiz in the archive.");
  if (revision !== undefined && revision !== row.version) throw new HttpError(409, "This quiz changed. Refresh your library first.");
  const form = { ...row.payload };
  // Never bring a frozen publication back on restore. Archive remains retryable
  // if the initial pause succeeds and another editor wins the draft write.
  if (!restore || form.archivedAt) await removeRecord("published", id, owner);
  if (restore) delete form.archivedAt;
  else form.archivedAt ||= new Date().toISOString();
  delete form.publishedAt;
  const saved = Boolean(row.payload.archivedAt) === !restore
    ? row : await writeRecord("forms", id, owner, form, row.version);
  // Close the race with a publish that read the draft before the version change.
  if (!restore) await removeRecord("published", id, owner);
  return { ...saved.payload, revision: saved.version };
}

async function removeAttachments(owner: string, attemptIds: string[]) {
  for await (const page of recordPages<Upload>("uploads", owner, { attemptIds, limit: 32 })) {
    for (const { id, payload } of page) {
      if (payload.public || !payload.attemptId || !attemptIds.includes(payload.attemptId)) continue;
      if (payload.owner !== owner || payload.storagePath !== owner + "/" + id || !/^[\w-]+$/.test(owner) || !/^[\w-]+$/.test(id))
        throw new HttpError(409, "An attachment needs review before deletion can finish.");
      if (cloudEnabled()) {
        await supabaseFetch("/storage/v1/object/heyquiz", {
          method: "DELETE", body: JSON.stringify({ prefixes: [payload.storagePath] }),
        });
      } else {
        await fs.rm(path.join(dataDirectory(), "files", owner, id), { force: true });
      }
      await removeRecord("uploads", id, owner);
    }
  }
}

const associated = [
  "integrations", "deliveries", "meta_sources", "meta_jobs", "meta_contexts",
  "result_email_jobs", "result_email_tests", "result_reports", "contact_segments",
  "landing_visits", "attempts", "submissions",
] as const;

/** Keep the marked draft until the last batch. After a lost response the same
 * confirmation can be retried, but restoring partially deleted data is forbidden. */
export async function deleteArchivedQuiz(id: string, owner: string, confirmation: string, archivedAt: string) {
  const row = await source(id, owner);
  if (!archivedAt || row.payload.archivedAt !== archivedAt || confirmation !== (row.payload.title.trim() || id))
    throw new HttpError(409, "Check the archived quiz and enter its exact title.");
  if (!row.payload.deletionStartedAt) {
    await writeRecord("forms", id, owner, { ...row.payload, deletionStartedAt: new Date().toISOString() }, row.version);
    await revokeFormResultReports(id, owner);
  }
  await removeRecord("published", id, owner);
  for (const kind of associated) {
    const rows = await recordPage(kind, owner, { formId: id, limit: 32 });
    if (!rows.length) continue;
    if (kind === "attempts" || kind === "submissions") await removeAttachments(owner, rows.map(r => r.id));
    for (let start = 0; start < rows.length; start += 6) {
      await Promise.all(rows.slice(start, start + 6).map(r => kind === "submissions"
        ? deleteSubmission(r.id, id, owner) : removeRecord(kind, r.id, owner)));
    }
    return { done: false, removed: rows.length };
  }
  await revokeFormResultReports(id, owner);
  await removeRecord("forms", id, owner);
  return { done: true, removed: 1 };
}
