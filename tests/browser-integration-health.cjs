const assert = require("node:assert/strict");
const { chromium, webkit } = require("playwright");
const base = process.env.TEST_BASE_URL || "http://127.0.0.1:3130";
assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
const headers = { Origin: base };
const engine = process.env.QA_BROWSER === "webkit" ? webkit : chromium;

(async () => {
  const browser = await engine.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  const id = "qa-worker-" + Date.now();
  const endpoint = base + "/api/forms/" + id;
  let created = false;
  try {
    assert.ok((await context.request.post(base + "/api/auth", { headers, data: { local: true } })).ok());
    const response = await context.request.post(base + "/api/forms", { headers, data: {
      id, title: "Retry worker", mode: "survey",
      questions: [{ id: "q", type: "short_answer", title: "Any questions?" }],
    } });
    assert.equal(response.status(), 201, await response.text());
    created = true;
    const initial = await context.request.get(endpoint + "/integrations");
    assert.ok(initial.ok(), await initial.text());
    const data = await initial.json();
    assert.ok(Object.hasOwn(data, "schedulerHealth"));
    assert.ok(Object.hasOwn(data, "schedulerLastSuccessAt"));
    assert.ok(!JSON.stringify(data).includes("tokenHash"));
    let health = "unverified";
    const timestamp = Date.now() - 600000;
    await page.route(endpoint + "/integrations", route => {
      if (route.request().method() === "POST") {
        assert.equal(route.request().postDataJSON().action, "dispatch");
        return route.fulfill({ status: 202, json: { queued: true } });
      }
      return route.fulfill({ json: { ...data, schedulerConfigured: true, schedulerCadence: "minute",
        deliveryAllowed: true, schedulerHealth: health, schedulerLastSuccessAt: health === "unverified" ? null : timestamp } });
    });
    await page.goto(base + "/editor/" + id + "?section=integrate");
    const status = page.getByRole("status").filter({ hasText: "Expected every minute." });
    await status.getByText(/No successful retry run/).waitFor();
    assert.equal(await status.locator("time").count(), 0);
    for (const [state, expected] of [["overdue", /is overdue/], ["failed", /run failed/], ["recent", /completed a recent run/]]) {
      health = state;
      await page.getByRole("button", { name: "Process due deliveries" }).click();
      await status.getByText(expected).waitFor();
      assert.equal(await status.locator("time").getAttribute("datetime"), new Date(timestamp).toISOString());
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await status.scrollIntoViewIfNeeded();
    assert.ok(await status.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth));
    assert.deepEqual(errors, []);
    console.log("PASS local integration status API, mocked worker states and mobile status width");
  } finally {
    if (created) await context.request.delete(endpoint, { headers });
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
