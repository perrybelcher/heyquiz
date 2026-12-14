// Real projectors, API route and CSV code with deliberately short storage pages.
// The mock returns unrelated records too, exercising the second ownership check.
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), Module = require("node:module"), ts = require("typescript");
require.extensions[".ts"] = (m,f) => m._compile(ts.transpileModule(fs.readFileSync(f,"utf8"), {compilerOptions: {module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f);
const original = Module._load, root = path.resolve(__dirname, ".."), reads = [];
const forms = Array.from({length: 29}, (_, i) => ({ id: "quiz" + i, title: "Test " + i, questions: [{id:"q",title:"PRIVATE QUIZ CONTENT"}] }));
let owner = "workspace-a";
const { HttpError } = require("../lib/errors.ts");
Module._load = function (id, parent, main) {
  if (id === "@/lib/auth") return { ...original.call(this, path.join(root,"lib/auth.ts"),parent,main), requireUser: async () => {
    if (!owner) throw new HttpError(401, "Sign in"); return {id: owner};
  }};
  if (id === "@/lib/storage") return {
    ownedForm: async (id, who) => who === "workspace-a" ? forms.find(form => form.id === id) : null,
    getAllForms: async who => who === "workspace-a" ? forms : [],
  };
  return original.call(this, id.startsWith("@/") ? path.join(root,id.slice(2)) : id, parent, main);
};
const question = {id:"q", type:"multiple_choice",title:"Which?",options:[{id:"a",label:"One"},{id:"b",label:"Two"}]};
const rows = Array.from({length:55}, (_, i) => ({
  id: "r" + String(i).padStart(3,"0"), owner_id: owner, payload: {id:"stale-id", formId:"quiz0",
    submittedAt:new Date(Date.UTC(2026,1,1,0,0,i)).toISOString(),
    totalPointsPossible:0,totalPointsEarned:0,percentageScore:100,passed:true,
    contact:{name:"Reader "+i,email:"reader"+i+"@example.test",marketingConsent:i%2===0},
    answers:{q:i%2===0?"a":"b", private:"PRIVATE VALUE"},grading:[{questionId:"q",questionTitle:"Which?",userAnswer:i%2===0?"One":"Two"}],
    marketing:{kind:"scorecard",title:"Same title",outcomeId:i%2===0?"first":"second",overallScore:i===54?0:i===53?null:81,categories:[]}
  }
}));
rows.push({...rows[0],id:"foreign",owner_id:"workspace-b"}, {...rows[1],id:"foreignQuiz",payload:{...rows[1].payload,formId:"not-owned"}});
const attempts = rows.map(r => ({...r,payload:{form:{id:r.payload.formId,questions:[question]},startedAt:Date.UTC(2026,0,31),preview:false,reached:["q"]}}));
const records = require("../lib/records.ts");
records.recordPages = async function* (kind, who, options) {
  assert.equal(who,"workspace-a"); reads.push({kind,...options});
  const data = kind === "attempts" ? attempts : rows;
  for (let i=0;i<data.length;i+=7) yield data.slice(i,i+7);
};
const {POST} = require("../app/api/report-pages/route.ts");
const {emptyContactFilters} = require("../lib/contact-filters.ts");
const {historicalAnswerVersionId} = require("../lib/contact-answer-cohort-server.ts");
const {parseContactAnswerCohort} = require("../lib/contact-answer-cohort.ts");
const {summarizeAnalytics} = require("../lib/analytics.ts");
const {reportScore} = require("../lib/submission-reporting.ts");
const origin = "http://localhost";
const call = (body,from=origin) => POST(new Request(origin+"/api/report-pages",{method:"POST",headers:{Origin:from,"Content-Type":"application/json"},body:JSON.stringify(body)}));
const page = async body => {
  const result = await call(body); assert.equal(result.status,200,await result.clone().text());
  assert.equal(result.headers.get("cache-control"),"private, no-store");
  const data = await result.json(); assert.ok(data.rows.length<=25);
  assert.ok(!JSON.stringify(data).includes("foreign")); return data;
};
const csv = async body => {
  const result = await call({...body,csv:true});assert.equal(result.status,200);
  assert.match(result.headers.get("content-type"),/^text\/csv/);
  const text=await result.text(); assert.ok(!text.includes("foreign"));
  return text.split("\r\n");
};
(async()=>{
  const base={view:"responses",formId:"quiz0",page:1,filters:{query:"",from:"",to:""}};
  owner=null;assert.equal((await call(base)).status,401);
  owner="workspace-b";assert.equal((await call(base)).status,404);
  assert.equal((await call({...base,csv:true})).status,404);
  owner="workspace-a";assert.equal((await call(base,"https://different.example")).status,403);
  for (const body of [{...base,page:0},{...base,page:1.5},{...base,owner:"other"},{...base,filters:{...base.filters,from:"2026-02-31"}}])
    assert.equal((await call(body)).status,400);
  assert.equal(reads.length,0);
  console.log("PASS owner checks, malformed filters, wrong origin and wrong workspace including CSV before data reads");
  let result=await page({view:"reports",page:1,query:""});
  assert.equal(result.total,29);assert.equal(result.rows.length,25);assert.equal(result.rows[0].responseCount,55);
  assert.equal(reads.at(-1).summaryOnly,true);assert.equal(reads.at(-1).formIds.length,25);
  assert.ok(!JSON.stringify(result).includes("PRIVATE"));
  result=await page({view:"reports",page:2,query:""});assert.equal(result.rows.length,4);
  result=await page({view:"reports",page:2,query:"TEST 28"});assert.equal(result.rows[0].id,"quiz28");assert.equal(result.page,1);
  const contacts={view:"contacts",page:2,consent:"yes",quizId:"quiz0",query:""};
  result=await page(contacts);assert.equal(result.matching,28);assert.equal(result.total,55);assert.equal(result.rows.length,3);
  assert.equal(reads.at(-1).contactOnly,true);assert.ok(!JSON.stringify(result).includes("PRIVATE"));
  assert.equal((await page({...contacts,query:"reader0@"})).rows[0].id,"r000");
  assert.equal((await call({...contacts,quizId:"not-owned"})).status,404);
  console.log("PASS report rows and workspace contacts page across short batches, filter before slicing, no raw answers");
  const pages=await Promise.all([1,2,3].map(n=>page({...base,page:n})));
  assert.deepEqual(pages.map(p=>p.rows.length),[25,25,5]);
  assert.deepEqual(pages.flatMap(p=>p.rows.map(r=>r.id)),rows.slice(0,55).reverse().map(r=>r.id));
  assert.equal(reads.at(-1).formId,"quiz0");
  assert.equal((await page({...base,filters:{...base.filters,query:"reader0@"}})).matching,1);
  const filtered={...base,filters:{...base.filters,query:"One"}};
  assert.equal((await page(filtered)).matching,28);
  assert.equal((await csv(filtered)).length,29);
  assert.equal((await csv(base)).length,56);
  const editor={view:"editor",formId:"quiz0",query:"81",page:1};
  result=await page(editor);assert.equal(result.matching,53);assert.equal(result.stats.scorecards,55);
  assert.equal(result.stats.passedCount,0);assert.equal(result.stats.failedCount,0);
  for (const body of [base]) {
    const exported=await csv(body);
    assert.ok(exported[1].includes('"0","","","Recorded"'));
    assert.ok(exported[2].includes('"","","","Recorded"'));
    assert.ok(exported[3].includes('"81","","","Recorded"'));
  }
  const editorCsv=await csv({...editor,query:""});
  assert.equal(editorCsv.length,56);
  assert.match(editorCsv[0],/^"Submission ID","Date & Time","Score %","Points Earned","Total Possible","Passed"/);
  assert.ok(editorCsv[1].includes(',0,,,"Recorded"'));
  assert.ok(editorCsv[2].includes(',,,,"Recorded"'));
  assert.ok(editorCsv[3].includes(',81,,,"Recorded"'));
  assert.ok(editorCsv[1].endsWith('"One"')); assert.ok(!editorCsv.join("").includes("@example.test"));
  for(const score of [null,undefined,-1,NaN,120])assert.equal(reportScore({marketing:{kind:"scorecard",overallScore:score}}),null);
  console.log("PASS stable newest-first pagination and all-page filtered CSV, scorecard 0, missing and actual scores without points or pass status");
  const conditions={...emptyContactFilters,answerVersion:historicalAnswerVersionId(question),answerOption:"a"};
  delete conditions.query;
  const directory={view:"directory",formId:"quiz0",page:2,filters:conditions,query:""};
  const defaults={...emptyContactFilters};delete defaults.query;
  assert.equal((await page({...directory,filters:defaults})).matching,55);
  assert.equal((await page({...directory,filters:defaults,query:"reader0@"})).matching,1);
  assert.throws(()=>require("../lib/contact-segment-schema.ts").parseContactSegmentFilters(defaults),/at least one/);
  assert.equal((await csv({...directory,filters:defaults})).length,56);
  for (const kind of ["personality","diagnostic","qualification"]) {
    const historical={...defaults,result:JSON.stringify([kind,"first","Same title"])};
    assert.equal((await page({...directory,filters:historical})).matching,0);
  }
  result=await page(directory);assert.equal(result.matching,28);assert.equal(result.rows.length,3);
  assert.equal(result.total,55);assert.equal(result.optedIn,28);assert.equal(result.resultOptions.length,2);
  assert.equal(Object.keys(result.contexts).length,3);assert.ok(!JSON.stringify(result).includes("PRIVATE"));
  const parsed=parseContactAnswerCohort(result.answerCohort,result.rows.map(r=>r.id),{version:conditions.answerVersion,option:"a"},55);
  assert.equal(parsed.counts.answered,55);assert.equal(parsed.matchingIds.length,3);
  assert.equal((await csv(directory)).length,29);
  assert.equal((await call({...directory,csv:true,filters:{...conditions,answerOption:"unknown"}})).status,400);
  const shifted=await page({...directory,filters:{...conditions,from:"2026-02-01"},fromMs:Date.UTC(2026,1,1,0,0,50)});
  assert.equal(shifted.matching,3);
  console.log("PASS full-cohort answer facets, page-only context and answer membership, timezone boundary, complete CSV and stale-filter rejection");
  const summary=summarizeAnalytics(attempts[0].payload.form,attempts.slice(0,55),rows.slice(0,55).map(r=>({...r.payload,id:r.id})),"all",Date.UTC(2026,1,2));
  assert.deepEqual(summary.segments.map(s=>s.completions),[28,27]);
  assert.equal(new Set(summary.segments.map(s=>s.id)).size,2);assert.equal(new Set(summary.segments.map(s=>s.label)).size,2);
  console.log("PASS same-title outcomes remain separate with stable identity and distinct display labels");
})().catch(err=>{console.error(err);process.exitCode=1;}).finally(()=>{Module._load=original;});
