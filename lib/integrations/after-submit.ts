import { after } from "next/server";
import { dispatchSubmission } from "./service";
import { dispatchMeta } from "../meta/service";
// Reconciliation can recreate missing jobs if the post-response work is interrupted.
export function scheduleDeliveries(owner: string, formId: string, responseId: string) {
  after(async () => {
    await Promise.all([
      dispatchSubmission(owner, formId, responseId).catch(() => {
        console.error("Lead saved. Integration delivery requires a retry.");
      }),
      dispatchMeta(owner).catch(() => {
        console.error("Meta delivery requires a retry.");
      }),
    ]);
  });
}
