const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");
require.extensions[".ts"] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }
}).outputText, f);

const { FormSchema } = require("../lib/schema.ts");
const { validateFlowRouting } = require("../lib/flow-routing.ts");
const { HttpError } = require("../lib/errors.ts");
const form = FormSchema.parse({
  id: "timed-quiz", title: "Timed choice", mode: "quiz", settings: { timerMinutes: 1 },
  questions: [
    { id: "intro", type: "short_answer", title: "Note", required: true },
    { id: "pick", type: "multiple_choice", title: "Choose", required: true, points: 2,
      options: [{ id: "a", label: "Apple", isCorrect: true }, { id: "b", label: "Berry" }] },
    { id: "extra", type: "short_answer", title: "Only after Apple" },
  ],
  routing: { version: 1, entry: { kind: "question", id: "intro" }, routes: {
    intro: { rules: [], default: { kind: "question", id: "pick" } },
    pick: { rules: ["a", "b"].map(value => ({ id: "rule-" + value, match: "all",
      conditions: [{ questionId: "pick", operator: "equals", value }],
      destination: value === "a" ? { kind: "question", id: "extra" } : { kind: "automatic" } })) },
    extra: { rules: [], default: { kind: "automatic" } },
  } },
});
validateFlowRouting(form, true);
const attempt = { form, startedAt: Date.now(), preview: false };
let saved = 0;
const mocks = {
  "@/lib/auth": { HttpError, checkOrigin() {}, apiError(e) { if (!(e instanceof HttpError)) throw e; return Response.json({ error: e.message }, { status: e.status }); } },
  "@/lib/rate-limit": { rateLimit() {} },
  "@/lib/meta/service": { metaDecision() {} },
  "@/lib/integrations/after-submit": { scheduleDeliveries() {} },
  "@/lib/attempts": { getAttempt: async () => ({ id: "attempt", owner_id: "owner", payload: attempt }), publicResult: result => result },
  "@/lib/storage": { saveSubmission: async result => { saved++; return result; } },
  "@/lib/records": { writeRecord: async (_, id, owner, record) => Object.assign(attempt, record), readRecord: async () => null },
};
const load = Module._load;
Module._load = function(request, parent, main) {
  return mocks[request] ?? load.call(this, request.startsWith("@/") ? path.resolve(__dirname, "..", request.slice(2)) : request, parent, main);
};
const { POST } = require("../app/api/forms/[id]/submit/route.ts");
Module._load = load;
const submit = answers => POST(new Request("http://localhost/submit", {
  method: "POST", body: JSON.stringify({ token: "test", answers }),
}), { params: Promise.resolve({ id: form.id }) });

(async () => {
  const answers = { intro: "hello", extra: "unreachable" };
  assert.equal((await submit(answers)).status, 422, "cannot finish before the deadline");
  attempt.startedAt -= 61_000;
  assert.equal((await submit({ ...answers, pick: "unknown" })).status, 422, "invalid options are not missing answers");
  const rule = form.routing.routes.pick.rules.pop();
  assert.equal((await submit(answers)).status, 422, "genuinely broken branches still fail");
  form.routing.routes.pick.rules.push(rule);
  assert.equal(saved, 0);
  const response = await submit(answers);
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.deepEqual(result.answers, { intro: "hello" });
  assert.deepEqual(result.grading.map(q => q.questionId), ["intro", "pick"]);
  assert.equal(result.totalPointsPossible, 2);
  assert.equal(result.totalPointsEarned, 0);
  assert.equal(attempt.completed, true);
  assert.deepEqual(await (await submit({ intro: "late", pick: "a" })).json(), result);
  assert.equal(saved, 1, "retry returns the original score");
  console.log("PASS timed branching validates coverage, grades the reached path only, and returns the same saved result on retry");
})().catch(error => { console.error(error); process.exitCode = 1; });
