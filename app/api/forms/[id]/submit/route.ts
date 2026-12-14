import { readJsonRequest } from "@/lib/errors";
import { metaDecision, registerMetaAttempt } from "@/lib/meta/service";
import { rateLimit } from "@/lib/rate-limit";
import { scheduleDeliveries } from "@/lib/integrations/after-submit";
import type { QuizSubmissionResult } from "@/lib/schema";
import { parseContact } from "@/lib/contacts";
import { evaluateMarketing } from "@/lib/marketing";
import { apiError, checkOrigin, HttpError } from "@/lib/auth";
import { getAttempt, publicResult } from "@/lib/attempts";
import { saveSubmission } from "@/lib/storage";
import { ConflictError, writeRecord, readRecord } from "@/lib/records";
import { gradeQuizSubmission } from "@/lib/scoring";
import { isUnansweredChoiceBranch } from "@/lib/flow-routing";
import {
  record,
  resolvePath,
  validationError,
  type Answers,
} from "@/lib/engine";
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    checkOrigin(req);
    rateLimit(req, "submit", 60);
    const { id } = await params,
      b = await readJsonRequest(req),
      r = await getAttempt(b.token, id),
      a = r.payload,
      form = a.form;
    if (!a.preview && form.meta?.enabled) {
      try { await registerMetaAttempt(r, b.metaToken, req, b.metaContext); } catch { console.error("Meta context could not be attached; quiz submission continues."); }
    }
    if (a.result) {
      const stored = !a.preview
        ? await readRecord<QuizSubmissionResult>("submissions", r.id)
        : null;
      if (!a.preview) scheduleDeliveries(r.owner_id, id, r.id);
      return Response.json(
        publicResult(
          stored?.owner_id === r.owner_id ? stored.payload : a.result,
          form,
        ),
      );
    }
    const contact =
      form.capture?.placement === "before_results"
        ? parseContact(form.capture, b.contact, form.revision)
        : undefined;
    const answers: Answers = record(b.answers);
    const path = resolvePath(form, answers);
    const timedOut = Boolean(
      form.settings.timerMinutes &&
        Date.now() - a.startedAt >= form.settings.timerMinutes * 60000,
    );
    if (path.incomplete && !(timedOut && isUnansweredChoiceBranch(form, answers, path.questions.at(-1))))
      throw new HttpError(422, "This quiz has an unconnected answer. Ask the quiz owner to review its flow.");
    const clean: Answers = {};
    for (const q of path.questions) {
      const value = answers[q.id];
      const error = validationError(q, value);
      if (error && !timedOut) throw new HttpError(422, `${q.title}: ${error}`);
      if (
        ["file_upload", "image_upload", "audio_recorder"].includes(q.type) &&
        value
      ) {
        const upload = await readRecord<{
          attemptId?: string;
          size: number;
          mime: string;
        }>("uploads", String(record(value).id));
        if (!upload || upload.payload.attemptId !== r.id)
          throw new HttpError(
            422,
            "The attachment does not belong to this response.",
          );
        if (
          upload.payload.size >
          Math.min(q.maxFileSizeMB || 10, 10) * 1024 * 1024
        )
          throw new HttpError(
            422,
            "The attachment exceeds this field’s size limit.",
          );
        if (
          q.type === "image_upload" &&
          !upload.payload.mime.startsWith("image/")
        )
          throw new HttpError(422, "This field requires an image.");
        if (
          q.type === "audio_recorder" &&
          !upload.payload.mime.startsWith("audio/")
        )
          throw new HttpError(422, "This field requires audio.");
      }
      if (q.type === "captcha" && !timedOut) {
        if (!process.env.TURNSTILE_SECRET_KEY)
          throw new HttpError(503, "Security verification is not configured.");
        const verification = await fetch(
          "https://challenges.cloudflare.com/turnstile/v0/siteverify",
          {
            method: "POST",
            body: new URLSearchParams({
              secret: process.env.TURNSTILE_SECRET_KEY,
              response: String(value || ""),
            }),
          },
        );
        const checked = await verification.json();
        if (!checked.success)
          throw new HttpError(
            422,
            "Please complete the security challenge again.",
          );
      }
      if (q.type !== "password") clean[q.id] = value;
    }
    const result = gradeQuizSubmission(form, clean);
    result.answers = clean;
    if (!a.preview) result.contact = contact;
    result.contactCaptured = Boolean(contact);
    result.marketing = evaluateMarketing(form, clean);
    result.metaDecision = metaDecision(form, result);
    const name = path.questions.find(
      (q) => q.type === "full_name" || q.type === "email",
    );
    if (name)
      result.respondentName = result.grading.find(
        (g) => g.questionId === name.id,
      )?.userAnswer;
    const saved = a.preview
      ? result
      : await saveSubmission(result, r.owner_id, r.id);
    // Progress and uploads may have changed the attempt. Never recreate an
    // attempt removed by permanent deletion while the submission was saving.
    let current = r;
    for (let retry = 0; ; retry++) {
      try {
        await writeRecord("attempts", r.id, r.owner_id, {
          ...current.payload,
          completed: true,
          completedAt: Date.now(),
          result: saved,
        }, current.version);
        break;
      } catch (error) {
        if (!(error instanceof ConflictError) || retry >= 3) throw error;
        current = await getAttempt(b.token, id);
        if (current.payload.completed) break;
      }
    }
    if (!a.preview) scheduleDeliveries(r.owner_id, id, r.id);
    return Response.json(publicResult(saved, form));
  } catch (e) {
    return apiError(e);
  }
}
