const assert = require("node:assert/strict"), fs = require("node:fs"), ts = require("typescript");
const { chromium, webkit } = require("playwright");
require.extensions[".ts"] = (m,f) => m._compile(ts.transpileModule(fs.readFileSync(f,"utf8"), {compilerOptions: {module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f);
const {writeRecord,cloudEnabled,removeRecord}=require("../lib/records.ts");
const base=process.env.TEST_BASE_URL, headers={Origin:base}, id="qa-pages-"+Date.now(), api=base+"/api/forms/"+id;
assert.match(base||"",/^http:\/\/127\.0\.0\.1:\d+$/);
assert.ok(process.env.HEYQUIZ_DATA_DIR && !cloudEnabled());
(async()=>{
  const browser = await (process.env.QA_BROWSER==="webkit"?webkit:chromium).launch();
  const context = await browser.newContext({viewport:{width:1440,height:940}});
  const page = await context.newPage(), errors=[];
  page.on("pageerror",error=>errors.push(error.message));page.setDefaultTimeout(7500);
  page.on("response",async r=>{if(r.url().endsWith("/api/report-pages")&&!r.ok())console.error(r.status(),await r.text());});
  const responses=[];
  try {
    assert.ok((await context.request.post(base+"/api/auth",{headers,data:{local:true}})).ok());
    assert.ok((await context.request.post(base+"/api/forms",{headers,data:{id,title:"Response paging",mode:"survey",questions:[{id:"q",title:"Name",type:"short_answer"}]}})).ok());
    for (let i=0;i<27;i++) {
      const key=id+"-"+i;
      await writeRecord("submissions",key,"local",{id:key,formId:id,submittedAt:new Date(Date.UTC(2026,1,1,0,0,i)).toISOString(),grading:[],answers:{},totalQuestions:1,totalPointsEarned:0,totalPointsPossible:0,percentageScore:100,passed:true,
        contact:{email:"reader"+i+"@example.test",name:"Reader "+i,marketingConsent:true,placement:"before_results",purposeText:"Results",consentText:"Updates",privacyUrl:"",formRevision:1,recordedAt:"2026-02-01T00:00:00.000Z"},
        marketing:{kind:"scorecard",status:"scored",reasons:[],message:"Advice",title:"Level "+i,overallScore:i, categories:[]}},0);
      responses.push(key);
    }
    const nav = name => page.getByRole("navigation",{name});
    const download = async (target) => {
      const pending=page.waitForEvent("download");
      await target.getByRole("button",{name:"Export CSV",exact:true}).click();
      const csv=fs.readFileSync(await (await pending).path(),"utf8");
      assert.ok(csv.includes("Level 0") && csv.includes("Level 26"),"both pages in CSV");
    };
    await page.goto(base+"/editor/"+id+"?section=contacts");
    const directory=page.getByRole("region",{name:"Contact directory"});
    await directory.getByRole("heading",{name:"Contacts (27)",exact:true}).waitFor();
    await nav("Contact pages").getByRole("button",{name:"Next"}).click();
    await directory.locator("summary").filter({hasText:"Reader 0 ·"}).waitFor();
    await download(directory);
    await directory.getByLabel("Search contacts").fill("reader25@example.test");
    await directory.getByRole("heading",{name:"Contacts (1)",exact:true}).waitFor();
    await page.goto(base+"/editor/"+id+"?section=results");
    await nav("Submission pages").getByRole("button",{name:"Next"}).click();
    await page.getByText("Overall score 0%",{exact:true}).first().waitFor();
    await download(page);
    await page.getByPlaceholder("Search by ID, score, or tier...").fill("Level 26");
    await page.getByText("Overall score 26%",{exact:true}).first().waitFor();
    assert.deepEqual(errors,[]);
    console.log("PASS editor directory and results second pages, filters, zero scorecard and full exports");
  } catch(e) {console.error(errors,(await page.locator("body").innerText()).slice(0,1250));throw e;}
  finally {for(const key of responses) await removeRecord("submissions",key,"local"); await context.request.delete(api,{headers}); await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
