import { dispatch, deliveryAllowed } from "@/lib/integrations/service";
import { authorizeScheduler, recordWorkerRun } from "@/lib/integrations/scheduler";
export const runtime = "nodejs";
export const maxDuration = 60;
export async function GET(req: Request) {
  try {
    if (!(await authorizeScheduler(req.headers.get("authorization"))))
      return Response.json({ error: "Unauthorized." }, { status: 401 });
    if (!deliveryAllowed())
      return Response.json({ processed: 0, disabled: true }, { headers: { "Cache-Control": "no-store" } });
    await recordWorkerRun("startedAt");
    try {
      const result = await dispatch();
      await recordWorkerRun("succeededAt");
      return Response.json(result, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      await recordWorkerRun("failedAt");
      throw error;
    }
  } catch {
    return Response.json(
      { error: "Delivery processing failed. Stored jobs will be retried." },
      { status: 503 },
    );
  }
}
