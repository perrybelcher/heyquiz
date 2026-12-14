import { ownedForm, publishForm, pauseFormPublication } from "@/lib/storage";
import { requireUser, apiError, checkOrigin, HttpError } from "@/lib/auth";
import { publicationFingerprint, type PublicationReceipt } from "@/lib/publication";
import { readRecord } from "@/lib/records";
import type { FormSchemaType } from "@/lib/schema";
const privateHeaders = { "Cache-Control": "private, no-store" };

/** Reconcile a lost write response without retrying the mutation or starting a quiz. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser(), { id } = await params;
    if (!(await ownedForm(id, user.id))) throw new HttpError(404, "Quiz not found.");
    const live = await readRecord<FormSchemaType>("published", id);
    if (live && (live.owner_id !== user.id || live.payload.id !== id)) throw new HttpError(404, "Quiz not found.");
    const publication: PublicationReceipt | null = live
      ? { version: 1, formId: id, fingerprint: publicationFingerprint(live.payload) }
      : null;
    return Response.json({ formId: id, publication }, { headers: privateHeaders });
  } catch (error) {
    const response = apiError(error);
    response.headers.set("Cache-Control", privateHeaders["Cache-Control"]);
    return response;
  }
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    checkOrigin(req);
    const u = await requireUser(),
      { id } = await params,
      form = await ownedForm(id, u.id);
    if (!form) throw new HttpError(404, "Quiz not found.");
    // The editor pins the exact draft it reviewed. Existing API consumers
    // without a precondition still request publication of the latest draft.
    const expected = req.headers.get("If-Match");
    if (expected !== null && expected !== `"${form.revision}"`)
      throw new HttpError(412, "This quiz changed elsewhere. Refresh and review the latest draft before publishing. Nothing was published.");
    if (
      form.questions.some((q) => q.type === "captcha") &&
      (!process.env.TURNSTILE_SITE_KEY || !process.env.TURNSTILE_SECRET_KEY)
    )
      throw new HttpError(
        422,
        "Connect Cloudflare Turnstile before publishing a security challenge.",
      );
    await publishForm(form, u.id);
    // publishForm writes this captured source plus publishedAt, which the
    // comparison excludes. Do not reread a potentially newer draft afterwards.
    const publication: PublicationReceipt = { version: 1, formId: id, fingerprint: publicationFingerprint(form) };
    return Response.json({ success: true, url: `/play/${id}`, publication }, { headers: privateHeaders });
  } catch (e) {
    const response = apiError(e);
    response.headers.set("Cache-Control", privateHeaders["Cache-Control"]);
    return response;
  }
}

/** Reversible publication pause; never delete the quiz or retire its result links. */
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    checkOrigin(req);
    const user = await requireUser(), { id } = await params;
    if (!(await pauseFormPublication(id, user.id))) throw new HttpError(404, "Quiz not found.");
    return Response.json({ success: true, published: false }, { headers: privateHeaders });
  } catch (error) { const response = apiError(error); response.headers.set("Cache-Control", privateHeaders["Cache-Control"]); return response; }
}
