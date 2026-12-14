import { recordPages } from "./records";
import type { FormSchemaType, QuizSubmissionResult } from "./schema";
import { reportActivity } from "./report-activity";
import { contactCategoryOptions, contactPage, contactResultOptions, emptyContactFilters, filterContacts, type ContactFilters } from "./contact-filters";
import { editorResponsesCsv, filterResponses, responsesCsv, RESPONSE_PAGE_SIZE, type ResponseFilters } from "./report-responses";
import { reportOutcome, reportScore } from "./submission-reporting";
import { contactContextExport, contactContextOptions, projectContactContext, type ContactContexts } from "./contact-context";
import { createContactAnswerCollector } from "./contact-answer-cohort-server";
import { contactExportRows, contactsCsv } from "./contacts";
import type { Attempt } from "./attempts";

type Summary = Pick<FormSchemaType, "id" | "title" | "updatedAt" | "publishedAt" | "archivedAt">;
export type ReportPage<T> = { rows: T[]; page: number; pages: number; start: number; end: number; total: number; matching: number };

function windowFor<T>(rows: T[], requested: number, total: number, matching: number): ReportPage<T> {
  const pages = Math.max(1, Math.ceil(matching / RESPONSE_PAGE_SIZE));
  const page = Math.min(requested, pages);
  const offset = (page - 1) * RESPONSE_PAGE_SIZE;
  const visible = rows.slice(offset, offset + RESPONSE_PAGE_SIZE);
  return { rows: visible, page, pages, start: matching ? offset + 1 : 0, end: offset + visible.length, total, matching };
}

export async function reportsPage(owner: string, forms: Summary[], query = "", requested = 1) {
  const term = query.trim().toLowerCase();
  const matches = forms.filter(form => form.title.toLowerCase().includes(term));
  const page = windowFor(matches, requested, forms.length, matches.length);
  const ids = new Set(page.rows.map(form => form.id));
  const activity = reportActivity([]);
  if (ids.size) {
    for await (const batch of recordPages<QuizSubmissionResult>("submissions", owner, { formIds: [...ids], summaryOnly: true })) {
      reportActivity(batch.filter(r => r.owner_id === owner && ids.has(r.payload.formId)).map(r => r.payload), activity);
    }
  }
  return { ...page, rows: page.rows.map(({ id, title, updatedAt, publishedAt, archivedAt }) =>
    ({ id, title, updatedAt, publishedAt, archivedAt, responseCount: 0, ...activity.get(id) })) };
}

// Storage pages are in record ID order. Keep only the newest N candidates for a
// display page, so sorting never retains every answer on a typical first visit.
function addBatch(rows: QuizSubmissionResult[], batch: QuizSubmissionResult[], limit: number) {
  rows.push(...batch);
  if (limit === Infinity) return;
  rows.sort((a, b) => b.submittedAt.localeCompare(a.submittedAt) || a.id!.localeCompare(b.id!));
  if (rows.length > limit) rows.length = limit;
}

export async function contactsPage(owner: string, ids: Set<string>, quizId = "", query = "", consent: ContactFilters["consent"] = "all", requested = 1) {
  const rows: QuizSubmissionResult[] = [];
  let total = 0, matching = 0;
  for await (const batch of recordPages<QuizSubmissionResult>("submissions", owner, { contactOnly: true })) {
    const owned = batch.filter(r => r.owner_id === owner && ids.has(r.payload.formId) && r.payload.contact);
    total += owned.length;
    const matches = filterContacts(owned.filter(r => !quizId || r.payload.formId === quizId).map(r => {
      const row = { ...r.payload, id: r.id, grading: [] };
      delete row.answers;
      return row;
    }), { ...emptyContactFilters, query, consent });
    matching += matches.length;
    addBatch(rows, matches, requested * RESPONSE_PAGE_SIZE);
  }
  return windowFor(rows, requested, total, matching);
}

export function emptyResponseStats() {
  return { total: 0, passedCount: 0, failedCount: 0, passRate: 0, averageScore: 0,
    recommendations: 0, scorecards: 0, tierCounts: Object.create(null) as Record<string, number> };
}

export async function responsesPage(owner: string, formId: string, filters: ResponseFilters = { query: "", from: "", to: "" }, requested = 1, editor?: FormSchemaType, csv = false) {
  const rows: QuizSubmissionResult[] = [];
  const stats = emptyResponseStats();
  let matching = 0, sum = 0;
  const query = filters.query.trim().toLowerCase();
  for await (const batch of recordPages<QuizSubmissionResult>("submissions", owner, { formId })) {
    const owned = batch.filter(r => r.owner_id === owner && r.payload.formId === formId).map(r => ({ ...r.payload, id: r.id }));
    stats.total += owned.length;
    if (editor) for (const row of owned) {
      if (row.marketing?.status === "matched") stats.recommendations++;
      if (row.marketing?.kind === "scorecard") stats.scorecards++;
      if (row.matchedTier) {
        const key = row.matchedTier.id;
        stats.tierCounts[key] = (stats.tierCounts[key] || 0) + 1;
      }
      const score = reportScore(row);
      if (score !== null && !row.marketing) {
        sum += score;
        if (row.passed) stats.passedCount++; else stats.failedCount++;
      }
    }
    const matches = editor ? owned.filter(row => {
      if (!query) return true;
      const score = reportScore(row);
      const status = row.marketing || score === null ? "recorded" : row.passed ? "passed" : "needs review";
      return [row.id, reportOutcome(row), score ?? "", status].some(value => String(value).toLowerCase().includes(query));
    }) : filterResponses(owned, filters);
    matching += matches.length;
    addBatch(rows, matches, csv ? Infinity : requested * RESPONSE_PAGE_SIZE);
  }
  if (csv) rows.sort((a, b) => b.submittedAt.localeCompare(a.submittedAt) || a.id!.localeCompare(b.id!));
  const graded = stats.passedCount + stats.failedCount;
  if (graded) {
    stats.passRate = Math.round(stats.passedCount * 100 / graded);
    stats.averageScore = Math.round(sum / graded);
  }
  return { ...windowFor(rows, requested, stats.total, matching), stats: { ...stats, tierCounts: { ...stats.tierCounts } }, ...(csv ? { csv: editor ? editorResponsesCsv(rows, editor.questions) : responsesCsv(rows) } : {}) };
}


// Join only this quiz's records, scanning each attempt page once instead of a
// separate network round trip per contact. Discard attempt snapshots immediately.
export async function directoryPage(owner: string, formId: string, filters: ContactFilters, requested: number, csv = false, bounds?: { fromMs?: number; untilMs?: number }) {
  const contacts = new Map<string, QuizSubmissionResult>();
  const contexts: ContactContexts = Object.create(null);
  const answers = createContactAnswerCollector(filters.answerVersion && filters.answerOption
    ? { version: filters.answerVersion, option: filters.answerOption } : null);
  const now = Date.now();
  for await (const batch of recordPages<QuizSubmissionResult>("submissions", owner, { formId, contactOnly: true })) {
    for (const row of batch) if (row.owner_id === owner && row.payload.formId === formId && row.payload.contact)
      contacts.set(row.id, { ...row.payload, id: row.id });
  }
  if (contacts.size) for await (const batch of recordPages<Attempt>("attempts", owner, { formId })) {
    for (const { id, owner_id, payload } of batch) {
      const row = contacts.get(id);
      if (!row || owner_id !== owner || payload.form?.id !== formId || payload.preview !== false) continue;
      contexts[id] = projectContactContext(row, payload, now);
      answers.add(row, payload);
    }
  }
  for (const [id, row] of contacts) if (!contexts[id]) {
    contexts[id] = projectContactContext(row, undefined, now);
    answers.add(row);
  }
  const cohort = answers.finish();
  const all = [...contacts.values()];
  const matching = filterContacts(all, filters, contexts, cohort, bounds);
  matching.sort((a, b) => b.submittedAt.localeCompare(a.submittedAt) || a.id!.localeCompare(b.id!));
  const page = contactPage(matching, requested);
  const visible = new Set(page.rows.map(r => r.id!));
  const rows = page.rows.map(row => {
    const summary = { ...row };
    delete summary.answers;
    return summary;
  });
  return { ...page, rows, total: all.length, matching: matching.length, optedIn: all.filter(r => r.contact?.marketingConsent === true).length,
    contexts: Object.fromEntries([...visible].map(id => [id, contexts[id]])),
    answerCohort: { ...cohort, matchingIds: cohort.matchingIds.filter(id => visible.has(id)) },
    resultOptions: contactResultOptions(all), categoryOptions: contactCategoryOptions(all),
    sourceOptions: contactContextOptions(all, contexts, "source"), campaignOptions: contactContextOptions(all, contexts, "campaign"),
    ...(csv ? { csv: contactsCsv(contactExportRows(matching).map((row, i) => ({ ...row, ...contactContextExport(matching[i], contexts) }))) } : {}) };
}
