import { readJsonRequest } from "@/lib/errors";
import { archiveQuiz, deleteArchivedQuiz } from "@/lib/quiz-archive";
import { ownedForm, saveForm } from "@/lib/storage";
import { FormSchema } from "@/lib/schema";
import { requireUser, apiError, checkOrigin, HttpError } from "@/lib/auth";
type Context = { params: Promise<{ id: string }> };
export async function GET(_: Request, { params }: Context) {
  try {
    const u = await requireUser(),
      { id } = await params,
      f = await ownedForm(id, u.id);
    if (!f) throw new HttpError(404, "Quiz not found.");
    return Response.json(f);
  } catch (e) {
    return apiError(e);
  }
}
export async function PUT(req: Request, { params }: Context) {
  try {
    checkOrigin(req);
    const u = await requireUser(),
      { id } = await params;
    if (!(await ownedForm(id, u.id)))
      throw new HttpError(404, "Quiz not found.");
    const body = FormSchema.parse({ ...(await readJsonRequest(req)), id });
    return Response.json(await saveForm(body, u.id));
  } catch (e) {
    return apiError(e);
  }
}
export async function PATCH(req: Request, { params }: Context) {
  try {
    checkOrigin(req);
    const user = await requireUser(), { id } = await params;
    const body = await readJsonRequest(req);
    if ((body.action !== "archive" && body.action !== "restore") || !Number.isSafeInteger(body.revision))
      throw new HttpError(400, "Choose a quiz and refresh its current version.");
    const form = await archiveQuiz(id, user.id, body.action === "restore", body.revision as number);
    return Response.json(form);
  } catch (e) { return apiError(e); }
}

export async function DELETE(req: Request, { params }: Context) {
  try {
    checkOrigin(req);
    const user = await requireUser(), { id } = await params;
    // Older clients cannot consent to removing responses. Preserve access.
    if (new URL(req.url).searchParams.get("mode") !== "permanent") {
      await archiveQuiz(id, user.id, false);
      return Response.json({ success: true, archived: true });
    }
    const body = await readJsonRequest(req);
    if (typeof body.confirmation !== "string" || typeof body.archivedAt !== "string")
      throw new HttpError(400, "Confirm the archived quiz before deleting.");
    const result = await deleteArchivedQuiz(id, user.id, body.confirmation, body.archivedAt);
    return Response.json(result);
  } catch (e) { return apiError(e); }
}
