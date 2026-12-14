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
  page.setDefaultTimeout(12000);
  const id = "qa-upload-" + Date.now();
  const api = base + "/api/forms/" + id;
  try {
    assert.ok((await context.request.post(base + "/api/auth", { headers, data: { local: true } })).ok());
    const created = await context.request.post(base + "/api/forms", { headers, data: {
      id, title: "Grouped uploads", mode: "quiz",
      settings: { presentation: "page", showReviewBeforeSubmit: false },
      questions: [
        { id: "one", type: "file_upload", title: "First file" },
        { id: "two", type: "file_upload", title: "Second file" },
        { id: "note", type: "short_answer", title: "Note" },
        { id: "pick", type: "multiselect", title: "Select two", points: 1,
          options: [{id:"a",label:"Apple",isCorrect:true},{id:"b",label:"Berry",isCorrect:true},{id:"c",label:"Celery"}] },
      ],
    }});
    assert.equal(created.status(),201,await created.text());
    const publication = await context.request.post(api + "/publish", { headers });
    assert.ok(publication.ok(),await publication.text());
    await page.goto(base + "/play/" + id);
    await page.getByRole("button", { name: "Let’s begin" }).tap();
    const files = page.locator('input[type="file"]');
    const submit = page.getByRole("button", { name: "Submit response" });
    const file = name => ({ name, mimeType:"text/plain", buffer:Buffer.from(name) });
    await page.route(base + "/api/media", route => route.fulfill({ status:503, json:{error:"Upload interrupted"} }), { times:1 });
    await files.first().setInputFiles(file("one.txt"));
    await page.getByText("Upload interrupted").waitFor();
    assert.ok(await submit.isEnabled());
    // Let the browser send native multipart requests (WebKit cannot replay
    // file bodies via route.fetch). Only delay delivery to the React handler.
    await page.evaluate(() => {
      const send = window.fetch.bind(window);
      window.heldUploads = [];
      window.fetch = async (...args) => {
        if (args[0] !== "/api/media") return send(...args);
        const response = await send(...args);
        return new Promise(resolve => window.heldUploads.push({status:response.status, release:()=>resolve(response)}));
      };
    });
    const release = i => page.evaluate(index => window.heldUploads[index].release(), i);
    for (const [i,name] of ["one.txt","two.txt"].entries()) {
      await files.nth(i).setInputFiles(file(name));
      await page.waitForFunction(index => window.heldUploads.length > index, i);
      assert.equal(await page.evaluate(index => window.heldUploads[index].status, i), 200);
      assert.ok(await submit.isDisabled());
    }
    const note = page.getByRole("textbox");
    await note.fill("During uploads");
    await page.getByText("Apple", { exact:true }).tap();
    await release(1);
    await page.getByText("two.txt").waitFor();
    assert.equal(await note.inputValue(),"During uploads");
    assert.ok(await submit.isDisabled());
    await note.fill("Latest text");
    await release(0);
    await page.getByText("one.txt").waitFor();
    assert.ok(await submit.isEnabled());
    assert.equal(await note.inputValue(),"Latest text");
    const saved = page.waitForResponse(api + "/submit");
    await submit.tap();
    const response = await saved;
    assert.ok(response.ok(),await response.text());
    const answers = response.request().postDataJSON().answers;
    assert.deepEqual([answers.one.name, answers.two.name, answers.note, answers.pick],["one.txt","two.txt","Latest text",["a"]]);
    assert.equal((await response.json()).percentageScore,50);
    await page.getByText(/0\.5 of 1/).waitFor();
    console.log("PASS failed upload recovery, two reversed uploads, text and choices retained, fractional grade");
  } finally {
    await context.request.delete(api, { headers });
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
