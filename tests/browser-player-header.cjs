const assert = require("node:assert/strict");
const { chromium, webkit, devices } = require("playwright");
const base = process.env.TEST_BASE_URL || "http://127.0.0.1:3196";
assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
const headers = { Origin: base };

async function run(engine, device) {
  const browser = await engine.launch();
  const context = await browser.newContext(device ? devices[device] : { viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  try {
    assert.ok((await context.request.post(base + "/api/auth", { headers, data: { local: true } })).ok());
    for (const logo of [false, true]) {
      const id = "qa-header-" + Date.now();
      const api = base + "/api/forms/" + id;
      const created = await context.request.post(base + "/api/forms", { headers, data: {
        id, title: "Coffee quiz", mode: "quiz",
        theme: { hidePippiBranding: true, ...(logo ? { logoUrl: "/pippi-logo.svg", logoHeight: 24 } : {}) },
        coverPage: { enabled: true, title: "What is your perfect coffee?", subtitle: "Tell us what you like and find your next favorite roast.", imageUrl: "/template-images/coffee.webp", buttonText: "Find my coffee" },
        settings: { feedbackMode: "immediate", ...(logo ? { timerMinutes: 5 } : {}) },
        questions: [{ id: "one", type: "short_answer", title: "Where do you drink coffee?" },
          { id: "two", type: "short_answer", title: "What is your favorite roast?" }],
      }});
      assert.equal(created.status(), 201, await created.text());
      try {
        const published = await context.request.post(api + "/publish", { headers, data: {} });
        assert.ok(published.ok(), await published.text());
        await page.goto(base + "/play/" + id);
        const header = page.locator(".hq-player > header");
        const start = page.getByRole("button", { name: "Find my coffee" });
        await start.waitFor();
        await page.evaluate(() => document.fonts.ready);
        assert.equal(await header.count(), Number(logo));
        if (logo) assert.ok((await header.boundingBox()).height <= 42);
        const bottom = await start.evaluate(el => el.getBoundingClientRect().bottom);
        assert.ok(bottom <= page.viewportSize().height, "Start button below fold at " + bottom);
        await start.click();
        const first = page.getByRole("heading", { name: "Where do you drink coffee?" });
        await first.waitFor();
        if (logo) await header.getByText(/\d+:\d\d/).waitFor();
        assert.equal(await header.count(), Number(logo));
        assert.ok((await first.boundingBox()).y < 220);
        await page.getByRole("textbox").fill("Home");
        const next = page.getByRole("button", { name: "Continue", exact: true });
        await next.click();
        await page.getByRole("heading", { name: "What is your favorite roast?" }).waitFor();
        await page.getByRole("button", { name: "Back", exact: true }).click();
        await first.waitFor();
        await next.waitFor();
        console.log("PASS", device || "desktop", logo ? "small logo and timer" : "no header", "button bottom", Math.ceil(bottom), "viewport", page.viewportSize().height);
      } finally {
        await context.request.delete(api, { headers });
      }
    }
  } finally { await browser.close(); }
}

(async () => {
  await run(chromium);
  await run(chromium, "Pixel 7");
  await run(webkit, "iPhone SE");
})().catch(error => { console.error(error); process.exitCode = 1; });
