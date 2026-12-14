const assert = require("node:assert/strict");
const { chromium, webkit } = require("playwright");
const base = process.env.TEST_BASE_URL;
assert.match(base || "", /^http:\/\/127\.0\.0\.1:\d+$/);
assert.ok(process.env.HEYQUIZ_DATA_DIR);
const headers = { Origin: base }, id = "qa-archive-" + Date.now(), title = "Archive example " + id;
const api = base + "/api/forms/" + id;
(async () => {
  const mobile = process.env.QA_BROWSER === "webkit";
  const browser = await (mobile ? webkit : chromium).launch();
  try {
    const context = await browser.newContext({viewport: mobile ? {width:375,height:812} : {width:1366,height:840}});
    const page = await context.newPage(), errors=[];
    page.setDefaultTimeout(7500);
    page.on("pageerror",error=>errors.push(error.message));
    const post = async (url,data={}) => {
      const r=await context.request.post(url,{headers,data});assert.ok(r.ok(),await r.text());return r.json();
    };
    await post(base+"/api/auth",{local:true});
    await post(base+"/api/forms",{id,title,mode:"survey",questions:[{id:"q",title:"Name",type:"short_answer"}]});
    await post(api+"/publish");
    const start = await post(api+"/start");
    await post(api+"/submit",{token:start.token,answers:{q:"Preserve this"}});
    await page.goto(base);
    const button = name => page.getByRole("button",{name,exact:true});
    const archive = async () => {
      await button("Actions for "+title).click();
      await button("Archive quiz").first().click();
      const dlg=page.getByRole("dialog",{name:"Archive this quiz?"});
      await dlg.getByRole("button",{name:"Archive quiz"}).click();
      await dlg.waitFor({state:"hidden"});
      await button(/^Archived \(/).click();
      await page.getByRole("heading",{name:title}).waitFor();
    };
    await archive();
    assert.equal((await context.request.get(base+"/play/"+id)).status(),404);
    assert.equal((await (await context.request.get(api+"/submissions")).json()).submissions.length,1);
    const item = page.getByRole("article").filter({hasText:title});
    await item.getByRole("button",{name:"Restore draft"}).click();
    await button("Actions for "+title).waitFor();
    assert.equal((await context.request.get(base+"/play/"+id)).status(),404);
    await archive();
    await item.getByRole("button",{name:"Delete permanently"}).click();
    const dialog = page.getByRole("dialog");
    const remove = dialog.getByRole("button",{name:"Delete permanently"});
    await dialog.getByRole("textbox").fill("another quiz");
    assert.ok(await remove.isDisabled());
    await dialog.getByRole("textbox").fill(title);
    assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await remove.click();
    await page.getByText("Quiz and response data deleted.").waitFor();
    assert.equal((await context.request.get(api)).status(),404);
    assert.deepEqual(errors,[]);
    console.log("PASS archive, response retention, draft restore, confirmation and permanent removal",mobile?"mobile":"desktop");
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
