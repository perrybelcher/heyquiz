const assert = require("node:assert/strict"),
  fs = require("node:fs"),
  ts = require("typescript");
require.extensions[".ts"] = (m, f) =>
  m._compile(
    ts.transpileModule(fs.readFileSync(f, "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    }).outputText,
    f,
  );
process.env.SUPABASE_URL = "https://pagination.invalid";
process.env.SUPABASE_SECRET_KEY = "sb_secret_test";
const { listRecords, recordPages, recordPage } = require("../lib/records.ts");
const rows = Array.from({ length: 1205 }, (_, i) => ({
  kind: "submissions",
  id: String(i).padStart(5, "0"),
  owner_id: "owner",
  version: 1,
  payload: { index: i },
}));
let calls = 0;
global.fetch = async (url, init) => {
  calls++;
  const u = new URL(url);
  assert.equal(u.searchParams.get("owner_id"), "eq.owner");
  assert.equal(init.headers.apikey, "sb_secret_test");
  assert.equal(init.headers.Authorization, undefined);
  const after = u.searchParams.get("id")?.slice(3) || "";
  const offset = Number(u.searchParams.get("offset") || 0);
  return Response.json(
    rows
      .filter((r) => r.id > after)
      .slice(
        offset,
        offset + Math.min(Number(u.searchParams.get("limit") || 1000), 137),
      ),
  );
};
(async () => {
  const r = await listRecords("submissions", "owner");
  assert.equal(
    r.length,
    1205,
    "Every row must be returned even when server caps pages below requested size",
  );
  assert.equal(new Set(r.map((x) => x.id)).size, 1205);
  assert.ok(calls > 1);
  const queries = [];
  global.fetch = async url => {
    const query = new URL(url).searchParams;
    queries.push(query);
    assert.equal(query.get("owner_id"),"eq.owner");
    assert.equal(query.get("order"),"id.asc");
    if (query.get("kind") !== "eq.submissions") return Response.json([]);
    assert.equal(query.get("payload->>formId"),"in.(quiz-a,quiz-b)");
    assert.equal(query.get("select"),"id,owner_id,kind,version,formId:payload->>formId,submittedAt:payload->>submittedAt");
    const start = query.get("id")?.slice(3) || "";
    return Response.json(["a","b","c"].filter(id=>id>start).slice(0,1).map(id=>({
      id, kind:"submissions", owner_id:"owner", version:1, formId:"quiz-a", submittedAt:"2026-01-01"
    })));
  };
  const result = [];
  for await (const page of recordPages("submissions","owner",{formIds:["quiz-a","quiz-b"],summaryOnly:true})) result.push(...page);
  assert.deepEqual(result.map(r=>r.id),["a","b","c"]);
  assert.deepEqual(result[0].payload,{formId:"quiz-a",submittedAt:"2026-01-01"});
  assert.equal(queries.length,4);
  await recordPage("attempts","owner",{formId:"quiz-a"});
  assert.equal(queries.at(-1).get("payload->form->>id"),"eq.quiz-a");
  await recordPage("deliveries","owner",{states:["pending","sending"],after:"cursor",dueAt:100,limit:30});
  const due=queries.at(-1);
  assert.equal(due.get("id"),"gt.cursor");
  assert.equal(due.get("payload->>state"),"in.(pending,sending)");
  assert.equal(due.get("payload->nextAttemptAt"),"lte.100");
  assert.equal(due.get("limit"),"30");
  await recordPage("uploads","owner",{attemptIds:["attempt-a","attempt-b"]});
  assert.equal(queries.at(-1).get("payload->>attemptId"),"in.(attempt-a,attempt-b)");
  await assert.rejects(recordPage("attempts","owner",{limit:-1}));
  console.log(
    "Cloud pagination: 1205 records, reduced server cap, owner filter and secret-key headers passed",
  );
})().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
