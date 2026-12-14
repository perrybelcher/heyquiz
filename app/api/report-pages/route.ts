import { z } from "zod";
import { requireUser, apiError, checkOrigin, HttpError } from "@/lib/auth";
import { readJsonRequest } from "@/lib/errors";
import { getAllForms, ownedForm } from "@/lib/storage";
import { contactsPage, directoryPage, reportsPage, responsesPage } from "@/lib/report-pages";
import { responseFilterError } from "@/lib/report-responses";
import { ContactSegmentValidationError, parseDirectoryFilters } from "@/lib/contact-segment-schema";
import { ContactAnswerQueryError } from "@/lib/contact-answer-cohort";

const query = z.string().max(4096);
const page = z.number().int().positive().max(10000000);
const formId = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
const csv = z.boolean().optional();
const filters = z.object({ query, from: z.string().max(10), to: z.string().max(10) }).strict();
const schema = z.discriminatedUnion("view", [
  z.object({ view: z.literal("reports"), query, page }).strict(),
  z.object({ view: z.literal("contacts"), query, page, quizId: z.union([formId, z.literal("")]), consent: z.enum(["yes","no","all"]) }).strict(),
  z.object({ view: z.literal("responses"), formId, page, filters, csv }).strict(),
  z.object({ view: z.literal("editor"), formId, page, query, csv }).strict(),
  z.object({ view: z.literal("directory"), formId, page, query, filters: z.record(z.string(), z.string()), csv,
    fromMs: z.number().finite().optional(), untilMs: z.number().finite().optional() }).strict(),
]);
const headers = { "Cache-Control": "private, no-store" };
const json = (data: unknown) => Response.json(data, { headers });

// POST here is a read. Search strings can contain names, phone numbers and emails.
export async function POST(request: Request) {
  try {
    checkOrigin(request);
    const { id: owner } = await requireUser();
    const parsed = schema.safeParse(await readJsonRequest(request));
    if (!parsed.success) throw new HttpError(400, "Check your page and filters.");
    const body = parsed.data;
    if (body.view === "reports") return json(await reportsPage(owner, await getAllForms(owner), body.query, body.page));
    if (body.view === "contacts") {
      const forms = await getAllForms(owner), ids = new Set(forms.map(form => form.id));
      if (body.quizId && !ids.has(body.quizId)) throw new HttpError(404, "Quiz not found.");
      return json(await contactsPage(owner, ids, body.quizId, body.query, body.consent, body.page));
    }
    const form = await ownedForm(body.formId, owner);
    if (!form) throw new HttpError(404, "Quiz not found.");
    if (body.view === "responses" && responseFilterError(body.filters))
      throw new HttpError(400, responseFilterError(body.filters));
    const data = body.view === "directory"
      ? await directoryPage(owner, body.formId, { ...parseDirectoryFilters(body.filters), query: body.query }, body.page, body.csv, body)
      : await responsesPage(owner, body.formId, body.view === "editor" ? { query: body.query, from: "", to: "" } : body.filters,
          body.page, body.view === "editor" ? form : undefined, body.csv);
    if (body.csv) return new Response("\uFEFF" + data.csv, { headers: { ...headers, "Content-Type": "text/csv;charset=utf-8" } });
    return json(data);
  } catch (error) {
    return apiError(error instanceof ContactSegmentValidationError || error instanceof ContactAnswerQueryError
      ? new HttpError(400, error.message) : error);
  }
}
