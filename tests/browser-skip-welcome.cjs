const assert = require("node:assert/strict");
const { chromium, webkit, devices } = require("playwright");
const base = process.env.TEST_BASE_URL || "http://127.0.0.1:3196";
assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
const headers = { Origin: base };

async function run(engine, device) {
  const browser = await engine.launch();
  const owner = await browser.newContext(device ? devices[device] : {});
  const id = "qa-welcome-" + Date.now();
  const api = base + "/api/forms/" + id;
  const url = base + "/play/" + id;
  const page = await owner.newPage();
  page.setDefaultTimeout(15000);
  let starts = 0, visits = 0;
  page.on("request", r => {
    if (r.url() === api + "/start") starts++;
    if (r.url() === api + "/visit") visits++;
  });
  const first = page.getByRole("heading", { name: "First question" });
  try {
    assert.ok((await owner.request.post(base + "/api/auth", { headers, data: { local: true } })).ok());
    const created = await owner.request.post(base + "/api/forms", { headers, data: {
      id, title: "Test introduction", mode: "quiz", settings: {},
      coverPage: { enabled: true, title: "Custom welcome", buttonText: "Custom start" },
      questions: [
        { id: "one", type: "multiple_choice", required: true, title: "First question",
          options: [{ id: "a", label: "Alpha" }, { id: "b", label: "Beta" }] },
        { id: "two", type: "short_answer", title: "Second question" },
      ],
    } });
    assert.equal(created.status(), 201, await created.text());
    await page.goto(base + "/editor/" + id);
    const toggle = page.getByRole("checkbox", { name: "Skip welcome screen" });
    await toggle.waitFor();
    assert.equal(await toggle.isChecked(), false);
    const waitForSave = () => page.waitForResponse(r => r.url() === api && r.request().method() === "PUT" && r.ok());
    await Promise.all([waitForSave(), toggle.check()]);
    const saved = await (await owner.request.get(api)).json();
    assert.equal(saved.settings.skipWelcome, true);
    assert.equal(saved.coverPage.buttonText, "Custom start");
    const published = await owner.request.post(api + "/publish", { headers, data: {} });
    assert.ok(published.ok(), await published.text());
    await page.goto(url + "?preview=1");
    await first.waitFor();
    assert.equal(starts, 1);
    await page.route(api + "/start", route => route.fulfill({ status: 503, json: { error: "Please retry" } }), { times: 1 });
    await page.goto(url);
    await page.getByRole("button", { name: "Try again" }).click();
    await first.waitFor();
    assert.equal(starts, 3);
    assert.equal(await page.locator("[data-landing-layout]").count(), 0);
    assert.ok(await first.evaluate(el => el.getBoundingClientRect().bottom < innerHeight && document.documentElement.scrollWidth <= innerWidth));
    await page.getByRole("radio", { name: "Alpha" }).click();
    const second = page.getByRole("heading", { name: "Second question" });
    await second.waitFor();
    await page.reload();
    await page.getByRole("button", { name: "Resume your response" }).click();
    await second.waitFor();
    assert.equal(starts, 3);
    await page.reload();
    await page.getByRole("button", { name: "Start over" }).click();
    await first.waitFor();
    assert.equal(starts, 4);
    await page.evaluate(() => sessionStorage.clear());
    await page.goto(url + "?embed=1");
    await first.waitFor();
    assert.equal(starts, 5);
    assert.equal(visits, 0);
    if (!device) {
      await page.goto(base + "/editor/" + id);
      await page.getByRole("group", { name: "Editor mode" }).getByRole("button", { name: "Advanced", exact: true }).click();
      await page.getByRole("button", { name: /^(Cover|Welcome)/ }).first().click();
      assert.equal(await toggle.isChecked(), true);
      await Promise.all([waitForSave(), toggle.uncheck()]);
      assert.ok((await owner.request.post(api + "/publish", { headers, data: {} })).ok());
      await page.evaluate(() => sessionStorage.clear());
      await page.goto(url);
      await page.getByRole("button", { name: "Custom start" }).waitFor();
      assert.equal(starts, 5);
      console.log("PASS advanced editor restores original welcome on republish");
    }
    console.log("PASS", device || "desktop", "save, preview, publish, retry, advance, resume, start over, embed");
  } catch (error) {
    console.error((await page.locator("body").innerText()).slice(0, 650));
    throw error;
  } finally {
    await owner.request.delete(api, { headers });
    await browser.close();
  }
}
(async () => {
  await run(chromium);
  await run(chromium, "Pixel 7");
  await run(webkit, "iPhone 13");
})().catch(error => { console.error(error); process.exitCode = 1; });
