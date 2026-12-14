import { recordPages, type StoredRecord } from "./records";

/** Legacy full-history readers and aggregate reports still need all pages of one quiz. */
export async function formRecords<T>(kind: "submissions" | "attempts" | "landing_visits", owner: string, formId: string, contactOnly = false) {
  const rows: StoredRecord<T>[] = [];
  for await (const batch of recordPages<T>(kind, owner, { formId, contactOnly })) rows.push(...batch);
  return rows;
}
