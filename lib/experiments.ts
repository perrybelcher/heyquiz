import type { FormSchemaType } from "./schema";
import type { Attempt } from "./attempts";
import type { ExperimentPlan } from "./experiment-plan";
import type { ExperimentEvidence } from "./experiment-evidence";
import { HttpError, verifyToken } from "./auth";
import { readRecord, type StoredRecord } from "./records";
import { reportRevokedBefore } from "./result-reports";
export interface Experiment {
  name: string;
  createdAt: number;
  active: boolean;
  variants: [FormSchemaType, FormSchemaType];
  /** Absent on older/basic tests; never infer a retrospective plan. */
  plan?: ExperimentPlan;
  /** Frozen owner-verified aggregate observation. Never stores the short-lived proof. */
  evidence?: ExperimentEvidence;
}
export interface ExperimentAssignment { id: string; visitor: string; variant: 0 | 1 }
type VariantState = { owned: boolean; published: boolean; retiredAt: number };
async function readVariantState(id: string, owner: string, publishedIds?: Set<string>): Promise<VariantState> {
  const [form, published, retiredAt] = await Promise.all([
    readRecord<FormSchemaType>("forms", id),
    publishedIds ? publishedIds.has(id) : readRecord<FormSchemaType>("published", id).then(row => row?.owner_id === owner),
    reportRevokedBefore(id, owner),
  ]);
  return { owned: form?.owner_id === owner, published, retiredAt };
}

/** Read each distinct variant once per listing, with bounded parallel storage reads. */
export async function listVariantStates(experiments: StoredRecord<Experiment>[], owner: string, publishedIds: Set<string>) {
  const ids = [...new Set(experiments.flatMap(row => row.payload.variants.map(variant => variant.id)))];
  const states = new Map<string, VariantState>();
  for (let i = 0; i < ids.length; i += 8) {
    await Promise.all(ids.slice(i, i + 8).map(async id => states.set(id, await readVariantState(id, owner, publishedIds))));
  }
  return states;
}

/** Frozen variants survive republishing, but never a quiz deletion or ownership change. */
export async function experimentBlockers(row: StoredRecord<Experiment>, states?: Map<string, VariantState>) {
  const issues = await Promise.all(row.payload.variants.map(async (variant, index) => {
    const state = states?.get(variant.id) ?? await readVariantState(variant.id, row.owner_id);
    if (!state.owned || !Number.isFinite(row.payload.createdAt) || row.payload.createdAt <= state.retiredAt)
      return { index, reason: "retired" as const };
    return state.published ? null : { index, reason: "unpublished" as const };
  }));
  return issues.filter(issue => issue !== null);
}

export async function availableExperiment(id: string) {
  const row = await readRecord<Experiment>("experiments", id);
  if (!row?.payload.active) throw new HttpError(410, "This experiment is paused or unavailable.");
  if ((await experimentBlockers(row)).length) throw new HttpError(410, "This experiment is currently unavailable.");
  return row;
}
// Assignment is signed by the server; clients cannot select an arm or substitute a quiz.
export async function resolveExperiment(token: unknown) {
  const claims = typeof token === "string" ? verifyToken(token) : null;
  if (!claims || claims.purpose !== "experiment" || typeof claims.experimentId !== "string" || typeof claims.visitor !== "string" || ![0, 1].includes(claims.variant as number))
    throw new HttpError(401, "Reopen the experiment link to continue.");
  const row = await availableExperiment(claims.experimentId);
  const assignment: ExperimentAssignment = { id: row.id, visitor: claims.visitor, variant: claims.variant as 0 | 1 };
  return { row, assignment, form: row.payload.variants[assignment.variant] };
}
export function experimentStats(id: string, attempts: Attempt[]) {
  // One visitor contributes at most once per metric. Retakes cannot inflate conversion rates.
  const visitors = new Map<string, { variant: 0 | 1; complete: boolean; lead: boolean; click: boolean }>();
  for (const a of [...attempts].sort((a, b) => a.startedAt - b.startedAt)) {
    const e = a.experiment;
    if (a.preview || e?.id !== id) continue;
    const v = visitors.get(e.visitor) || { variant: e.variant, complete: false, lead: false, click: false };
    if (v.variant !== e.variant) continue;
    v.complete ||= Boolean(a.completed);
    v.lead ||= Boolean(a.result?.contact || a.result?.contactCaptured);
    v.click ||= Boolean(a.offerClickedAt);
    visitors.set(e.visitor, v);
  }
  return ([0, 1] as const).map(variant => {
    const rows = [...visitors.values()].filter(v => v.variant === variant);
    return { visitors: rows.length, completions: rows.filter(v => v.complete).length, leads: rows.filter(v => v.lead).length, clicks: rows.filter(v => v.click).length };
  });
}
