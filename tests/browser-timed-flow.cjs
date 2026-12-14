const assert = require("node:assert/strict");
const { chromium, webkit, devices } = require("playwright");
const base = process.env.TEST_BASE_URL || "http://127.0.0.1:3196";
assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
const headers = { Origin: base };
const engine = process.env.QA_BROWSER === "webkit" ? webkit : chromium;

async function run() {
  const browser = await engine.launch();
  const context = await browser.newContext(devices[engine === webkit ? "iPhone 13" : "Pixel 7"]);
  const page = await context.newPage();
  const id = "qa-timed-flow-" + Date.now();
  const api = base + "/api/forms/" + id;
  let created = false;
  try {
    assert.ok((await context.request.post(base + "/api/auth", { headers, data: { local: true } })).ok());
    const response = await context.request.post(base + "/api/forms", { headers, data: {
      id, title: "Timed choice", mode: "quiz",
      settings: { timerMinutes: 0.1, feedbackMode: "end", showReviewBeforeSubmit: false },
      questions: [
        { id: "intro", type: "short_answer", title: "Your note", required: true },
        { id: "pick", type: "multiple_choice", title: "Pick one", required: true, points: 2,
          options: [{ id: "a", label: "Apple", isCorrect: true }, { id: "b", label: "Berry" }] },
      ],
      routing: { version: 1, entry: { kind: "question", id: "intro" }, routes: {
        intro: { rules: [], default: { kind: "question", id: "pick" } },
        pick: { rules: ["a", "b"].map(value => ({ id: "rule-" + value, match: "all",
          conditions: [{ questionId: "pick", operator: "equals", value }], destination: { kind: "automatic" } })) },
      } },
    } });
    assert.equal(response.status(), 201, await response.text());
    created = true;
    const publish = await context.request.post(api + "/publish", { headers, data: {} });
    assert.ok(publish.ok(), await publish.text());
    const submissions = [];
    await page.route(api + "/submit", route => {
      submissions.push(route.request().postDataJSON());
      return submissions.length === 1 ? route.fulfill({ status: 503, json: { error: "Try again later" } }) : route.continue();
    });
    page.setDefaultTimeout(15000);
    await page.goto(base + "/play/" + id);
    await page.getByRole("button", { name: "Let’s begin" }).tap();
    await page.getByRole("textbox").fill("Before timeout");
    await page.getByRole("button", { name: "Next", exact: true }).tap();
    await page.getByRole("heading", { name: "Pick one" }).waitFor();
    await page.getByText("Try again later", { exact: true }).waitFor();
    assert.equal(await page.getByRole("radio").count(), 0);
    assert.equal(await page.getByRole("button", { name: "Back" }).count(), 0);
    await page.getByRole("button", { name: "Retry submission" }).tap();
    await page.getByText("Response received", { exact: true }).waitFor();
    assert.equal(submissions.length, 2);
    assert.equal(submissions[0].token, submissions[1].token);
    assert.deepEqual(submissions.map(s => s.answers), [{ intro: "Before timeout" }, { intro: "Before timeout" }]);
    console.log("PASS timed flow locks answers, retries the same attempt and finishes an unanswered branch");
  } finally {
    if (created) await context.request.delete(api, { headers });
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
