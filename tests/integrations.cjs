const assert = require("node:assert/strict"),
  fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path"),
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
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "heyquiz-integrations-"));
process.env.HEYQUIZ_DATA_DIR = temp;
process.env.SESSION_SECRET = "test-only-integration-secret-32-characters";
for (const name of ["SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY", "SUPABASE_ANON_KEY", "SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY"]) delete process.env[name];
delete process.env.VERCEL;
const { writeRecord, readRecord, listRecords } = require("../lib/records.ts");
const { seal, unseal } = require("../lib/integrations/secrets.ts");
const { webhookUrl, publicAddress } = require("../lib/integrations/http.ts");
const s = require("../lib/integrations/service.ts");
const { IntegrationInput } = require("../lib/integrations/schema.ts");
const checks = [];
async function check(name, fn) {
  await fn();
  checks.push(name);
  console.log("PASS " + name);
}
let webhook, ghl;
const owner = "test-owner",
  formId = "test-quiz";
const defaults = {
  name: "QA webhook",
  provider: "webhook",
  enabled: true,
  consentOnly: true,
  url: "https://hooks.example.com/secret-path",
  signingSecret: "test-webhook-signing-secret",
  mappings: [
    { source: "result.title", target: "segment" },
    { source: "answers.campaign", target: "campaign" },
  ],
};
function result(id, consent = true) {
  return {
    id,
    formId,
    submittedAt: new Date().toISOString(),
    percentageScore: 80,
    answers: { campaign: "summer" },
    contact: {
      email: "qa@example.com",
      name: "QA Example",
      marketingConsent: consent,
      recordedAt: new Date(Date.now() + 100).toISOString(),
      consentText: "Optional marketing",
    },
    marketing: {
      kind: "segmentation",
      status: "matched",
      title: "Beginner",
      outcomeId: "beginner",
      categories: [],
    },
  };
}
// Real submit/contact routes persist the response before queueing delivery.
// Keep that production invariant in transport fixtures as lifecycle validation
// now rechecks the durable response immediately before sending.
async function enqueueSaved(submission) {
  if (!(await readRecord("submissions", submission.id))) {
    try { await writeRecord("submissions", submission.id, owner, submission, 0); }
    catch (error) { if (!(await readRecord("submissions", submission.id))) throw error; }
  }
  const retained = await readRecord("submissions", submission.id);
  assert.equal(retained.owner_id, owner);
  assert.equal(retained.payload.formId, formId);
  return s.enqueueSubmission(owner, retained.payload);
}
async function jobs() {
  return listRecords("deliveries", owner);
}
async function job(responseId, connectionId = webhook.id) {
  return (await jobs()).find(
    (r) =>
      r.payload.event.responseId === responseId &&
      r.payload.connectionId === connectionId,
  );
}
async function due(r) {
  return writeRecord(
    "deliveries",
    r.id,
    owner,
    { ...r.payload, nextAttemptAt: 0 },
    r.version,
  );
}
(async () => {
  try {
    await writeRecord("forms", formId, owner, { id: formId, questions: [] });
    await check(
      "Credential encryption is authenticated and owner-bound",
      () => {
        const value = seal({ token: "private" }, "owner:a");
        assert.equal(unseal(value, "owner:a").token, "private");
        assert.ok(!value.includes("private"));
        assert.throws(() => unseal(value, "owner:b"));
        assert.throws(() => unseal(value.slice(0, -3) + "abc", "owner:a"));
      },
    );
    await check(
      "Webhook validation rejects private networks, credentials and unsafe URLs",
      () => {
        for (const u of [
          "http://example.com",
          "https://user:pass@example.com",
          "https://127.0.0.1",
          "https://169.254.169.254",
          "https://10.0.0.1",
          "https://[::1]",
          "https://example.com:444",
          "https://example.com/#secret",
        ])
          assert.throws(() => webhookUrl(u), u);
        for (const ip of [
          "127.0.0.1",
          "10.0.0.1",
          "100.64.0.1",
          "172.16.1.1",
          "192.168.1.1",
          "169.254.169.254",
          "::1",
          "::ffff:127.0.0.1",
          "fc00::1",
          "2001:db8::1",
          "2002:7f00::1",
        ])
          assert.equal(publicAddress(ip), false, ip);
        assert.equal(publicAddress("8.8.8.8"), true);
        assert.equal(publicAddress("2606:4700:4700::1111"), true);
      },
    );
    await check(
      "Mapping validation rejects duplicate and prototype targets",
      () => {
        assert.equal(
          IntegrationInput.safeParse({
            ...defaults,
            mappings: [{ source: "score", target: "__proto__" }],
          }).success,
          false,
        );
        assert.equal(
          IntegrationInput.safeParse({
            ...defaults,
            mappings: [
              { source: "score", target: "same" },
              { source: "formId", target: "same" },
            ],
          }).success,
          false,
        );
      },
    );
    await check(
      "Saved connection hides credentials and checks ownership",
      async () => {
        webhook = await s.saveConnection(formId, owner, defaults);
        assert.equal(webhook.credentialsSaved, true);
        assert.ok(!JSON.stringify(webhook).includes("secret-path"));
        assert.ok(
          !JSON.stringify(webhook).includes("test-webhook-signing-secret"),
        );
        await assert.rejects(s.saveConnection(formId, "intruder", defaults));
        await assert.rejects(s.ownedConnection(webhook.id, formId, "intruder"));
        await assert.rejects(
          s.saveConnection(formId, owner, {
            ...defaults,
            id: webhook.id,
            revision: 0,
          }),
        );
      },
    );
    await check(
      "Concurrent enqueue creates one durable job per response/destination",
      async () => {
        await Promise.all([
          enqueueSaved(result("one")),
          enqueueSaved(result("one")),
        ]);
        assert.equal(
          (await jobs()).filter((r) => r.payload.event.responseId === "one")
            .length,
          1,
        );
      },
    );
    await check(
      "Signed webhook maps fields and concurrent workers send once",
      async () => {
        const j = await job("one");
        let sends = 0;
        const sender = async (url, body, headers) => {
          sends++;
          assert.equal(url, defaults.url);
          assert.equal(headers["Idempotency-Key"], j.id);
          assert.equal(JSON.parse(body).fields.segment, "Beginner");
          assert.equal(JSON.parse(body).fields.campaign, "summer");
          const expected = require("node:crypto")
            .createHmac("sha256", defaults.signingSecret)
            .update(headers["X-HeyQuiz-Timestamp"] + "." + body)
            .digest("hex");
          assert.equal(headers["X-HeyQuiz-Signature"], "sha256=" + expected);
          await new Promise((r) => setTimeout(r, 30));
          return { status: 202, body: "" };
        };
        await Promise.all([
          s.deliver(j.id, owner, sender),
          s.deliver(j.id, owner, sender),
        ]);
        await s.deliver(j.id, owner, sender);
        assert.equal(sends, 1);
        assert.equal(
          (await readRecord("deliveries", j.id)).payload.state,
          "delivered",
        );
      },
    );
    await check(
      "Declined consent records a skip without a network call",
      async () => {
        await enqueueSaved(result("declined", false));
        const j = await job("declined");
        assert.equal(j.payload.state, "skipped");
        await s.deliver(j.id, owner, async () => {
          throw Error("must never send");
        });
      },
    );
    await check(
      "Transient failure backs off and preserves the same delivery ID",
      async () => {
        await enqueueSaved(result("retry"));
        let j = await job("retry");
        await s.deliver(j.id, owner, async () => ({
          status: 429,
          body: "secret response must not be retained",
          retryAfter: "120",
        }));
        j = await readRecord("deliveries", j.id);
        assert.equal(j.payload.state, "pending");
        assert.ok(j.payload.nextAttemptAt >= Date.now() + 118000);
        assert.ok(!JSON.stringify(j).includes("secret response"));
        await due(j);
        await s.deliver(j.id, owner, async (_u, _b, h) => {
          assert.equal(h["Idempotency-Key"], j.id);
          return { status: 200, body: "" };
        });
        assert.equal(
          (await readRecord("deliveries", j.id)).payload.attempts,
          2,
        );
      },
    );
    await check("Typed temporary storage errors and CAS conflicts remain retryable", async () => {
      const { ServiceUnavailableError, ConflictError } = require("../lib/errors.ts");
      for (const [id, error] of [["typed-storage", new ServiceUnavailableError("Synthetic outage.", 2)], ["typed-cas", new ConflictError()]]) {
        await enqueueSaved(result(id));
        const queued = await job(id);
        await s.deliver(queued.id, owner, async () => { throw error; });
        assert.equal((await readRecord("deliveries", queued.id)).payload.state, "pending");
      }
    });
    await check(
      "Authentication errors and redirects do not retry automatically",
      async () => {
        for (const status of [401, 302]) {
          await enqueueSaved(result("status-" + status));
          const j = await job("status-" + status);
          await s.deliver(j.id, owner, async () => ({
            status,
            body: "sensitive",
          }));
          assert.equal(
            (await readRecord("deliveries", j.id)).payload.state,
            "failed",
          );
        }
      },
    );
    await check(
      "Repeated transport errors stop after six attempts",
      async () => {
        await enqueueSaved(result("timeout"));
        let j = await job("timeout");
        for (let n = 0; n < 6; n++) {
          await due(j);
          await s.deliver(j.id, owner, async () => {
            throw Error("private-url-token");
          });
          j = await readRecord("deliveries", j.id);
        }
        assert.equal(j.payload.state, "failed");
        assert.equal(j.payload.attempts, 6);
        assert.ok(!j.payload.lastMessage.includes("private-url-token"));
      },
    );
    await check(
      "HighLevel upsert preserves tags and unsubscribe settings",
      async () => {
        ghl = await s.saveConnection(formId, owner, {
          name: "HighLevel",
          provider: "gohighlevel",
          enabled: true,
          consentOnly: true,
          locationId: "location1",
          token: "test-private-token",
          tags: ["quiz-lead"],
          resultTag: true,
          mappings: [{ source: "result.title", target: "customfield1" }],
        });
        await enqueueSaved(result("ghl"));
        let j = await job("ghl", ghl.id);
        let calls = [];
        await s.deliver(j.id, owner, async (url, body, headers) => {
          calls.push(url);
          const b = JSON.parse(body);
          assert.equal(headers.Authorization, "Bearer test-private-token");
          if (url.endsWith("/upsert")) {
            assert.equal(b.createNewIfDuplicateAllowed, false);
            assert.equal(b.tags, undefined);
            assert.equal(b.dnd, undefined);
            assert.equal(b.customFields[0].fieldValue, "Beginner");
            return {
              status: 200,
              body: JSON.stringify({ contact: { id: "contact123" } }),
            };
          }
          assert.deepEqual(b.tags, ["quiz-lead", "heyquiz-beginner"]);
          return { status: 503, body: "" };
        });
        j = await readRecord("deliveries", j.id);
        assert.equal(j.payload.remoteContactId, "contact123");
        await due(j);
        await s.deliver(j.id, owner, async (url) => {
          assert.ok(url.endsWith("/contact123/tags"));
          return { status: 200, body: "" };
        });
        assert.equal(calls.filter((x) => x.endsWith("/upsert")).length, 1);
        assert.equal(
          (await readRecord("deliveries", j.id)).payload.state,
          "delivered",
        );
      },
    );
    await check("HighLevel setup trims Location IDs and reports safe actionable failures", async () => {
      assert.equal(IntegrationInput.parse({name: "GHL", provider: "gohighlevel", locationId: " location1 "}).locationId, "location1");
      for (const [status, expected] of [[401, "token"], [403, "contacts.write"], [422, "custom field"], [404, "Location ID"]]) {
        await enqueueSaved(result(`ghl-error-${status}`));
        const j = await job(`ghl-error-${status}`, ghl.id);
        await s.deliver(j.id, owner, async () => ({status, body: "secret-contact-data"}));
        const saved = (await readRecord("deliveries", j.id)).payload;
        assert.equal(saved.state, "failed");
        assert.ok(saved.lastMessage.includes(expected));
        assert.ok(!saved.lastMessage.includes("secret-contact-data"));
      }
    });
    await check(
      "HighLevel cannot be configured to send non-consenting leads",
      async () => {
        await assert.rejects(
          s.saveConnection(formId, owner, {
            name: "Bad",
            provider: "gohighlevel",
            locationId: "location1",
            token: "x",
            consentOnly: false,
          }),
        );
      },
    );
    await check("Synthetic HighLevel tests omit automation tags", async () => {
      const id = await s.createTest(formId, owner, ghl.id);
      let count = 0;
      await s.deliver(id, owner, async (url, body) => {
        count++;
        assert.ok(url.endsWith("/upsert"));
        assert.equal(JSON.parse(body).email, "heyquiz-test@example.com");
        return {
          status: 200,
          body: JSON.stringify({ contact: { id: "testcontact" } }),
        };
      });
      assert.equal(count, 1);
    });
    await check(
      "Connection edits stop old pending jobs until explicit retry",
      async () => {
        await enqueueSaved(result("changed"));
        const j = await job("changed");
        webhook = await s.saveConnection(formId, owner, {
          ...defaults,
          id: webhook.id,
          revision: webhook.revision,
          name: "Updated",
        });
        let sends = 0;
        await s.deliver(j.id, owner, async () => {
          sends++;
          return { status: 200, body: "" };
        });
        assert.equal(sends, 0);
        assert.equal(
          (await readRecord("deliveries", j.id)).payload.state,
          "failed",
        );
        await s.retryDelivery(formId, owner, j.id);
        await s.deliver(j.id, owner, async () => {
          sends++;
          return { status: 200, body: "" };
        });
        assert.equal(sends, 1);
      },
    );
    await check(
      "Disabling a connection prevents pending delivery",
      async () => {
        await enqueueSaved(result("pause"));
        const j = await job("pause");
        webhook = await s.saveConnection(formId, owner, {
          ...defaults,
          id: webhook.id,
          revision: webhook.revision,
          enabled: false,
        });
        await s.deliver(j.id, owner, async () => {
          throw Error("must not send");
        });
        assert.equal(
          (await readRecord("deliveries", j.id)).payload.state,
          "failed",
        );
        await assert.rejects(s.retryDelivery(formId, owner, j.id));
      },
    );
    await check(
      "Historical contacts are not backfilled on enabling",
      async () => {
        webhook = await s.saveConnection(formId, owner, {
          ...defaults,
          id: webhook.id,
          revision: webhook.revision,
        });
        const r = result("old");
        r.contact.recordedAt = "2020-01-01T00:00:00.000Z";
        await enqueueSaved(r);
        assert.equal(await job("old"), undefined);
      },
    );
    await check(
      "Reconciliation recovers after-results capture and is idempotent",
      async () => {
        const r = result("recover");
        await writeRecord("submissions", r.id, owner, {
          ...r,
          contact: undefined,
        });
        await s.dispatch(owner, formId, async () => ({
          status: 200,
          body: JSON.stringify({ contact: { id: "recovered" } }),
        }));
        assert.equal(await job("recover"), undefined);
        const old = await readRecord("submissions", r.id);
        await writeRecord("submissions", r.id, owner, r, old.version);
        // A newly queued deterministic ID can precede the worker cursor.
        // Confirm bounded recovery across the wrap as well as a fresh scan.
        for (let run = 0; run < 3; run++) {
          await s.dispatch(owner, formId, async () => ({
            status: 200,
            body: JSON.stringify({ contact: { id: "recovered" } }),
          }));
          if ((await job("recover"))?.payload.state === "delivered") break;
        }
        assert.equal((await job("recover")).payload.state, "delivered");
        await s.dispatch(owner, formId, async () => {
          throw Error("duplicate delivery");
        });
        assert.equal((await job("recover")).payload.attempts, 1);
      },
    );
    await check("Preview deployment never sends production data", async () => {
      process.env.VERCEL = "1";
      process.env.VERCEL_ENV = "preview";
      assert.deepEqual(
        await s.dispatch(owner, formId, async () => {
          throw Error("never send");
        }),
        { processed: 0, disabled: true },
      );
      delete process.env.VERCEL;
    });
    await check("History excludes lead payload and credentials", async () => {
      const h = await s.deliveryHistory(formId, owner);
      assert.ok(h.length);
      assert.ok(!JSON.stringify(h).includes("qa@example.com"));
      assert.ok(!JSON.stringify(h).includes("test-private-token"));
      assert.deepEqual(await s.deliveryHistory(formId, "other-owner"), []);
    });
    await check("Scheduler authentication supports Vault hash and rejects wrong credentials", async () => {
      const { authorizeScheduler, schedulerStatus } = require("../lib/integrations/scheduler.ts");
      const token = "synthetic-worker-token-with-at-least-32-characters";
      await writeRecord("meta", "integration-worker-auth", "system", { enabled: true, cadence: "minute", tokenHash: require("node:crypto").createHash("sha256").update(token).digest("hex") });
      assert.equal(await authorizeScheduler("Bearer " + token), true);
      assert.equal(await authorizeScheduler("Bearer " + "wrong".repeat(10)), false);
      assert.equal(await authorizeScheduler(null), false);
      assert.deepEqual(await schedulerStatus(), { configured: true, cadence: "minute", health: "unverified", lastSuccessAt: null });
      const row = await readRecord("meta", "integration-worker-auth");
      await writeRecord("meta", row.id, "system", { ...row.payload, enabled: false }, row.version);
      assert.equal(await authorizeScheduler("Bearer " + token), false);
    });
    await check("HTTP sender rejects mixed private DNS and pins the approved address", async () => {
      const dns = require("node:dns/promises"), https = require("node:https"), { EventEmitter } = require("node:events");
      const lookup = dns.lookup, request = https.request;
      const { sendHttps } = require("../lib/integrations/http.ts");
      let called = false;
      try {
        dns.lookup = async () => [{ address: "8.8.8.8", family: 4 }, { address: "127.0.0.1", family: 4 }];
        https.request = () => { called = true; throw Error("must not connect"); };
        await assert.rejects(sendHttps("https://example.com/hook", "{}", {}), /public IP/);
        assert.equal(called, false);
        dns.lookup = async () => [{ address: "8.8.8.8", family: 4 }];
        https.request = (url, options, response) => {
          assert.equal(url.hostname, "example.com"); assert.equal(options.family, 4);
          options.lookup(url.hostname, {}, (error, address, family) => { assert.equal(error, null); assert.equal(address, "8.8.8.8"); assert.equal(family, 4); });
          const req = new EventEmitter();
          req.destroy = error => { req.emit("error", error); req.emit("close"); };
          req.end = body => { assert.equal(body, "{}"); process.nextTick(() => {
            const res = new EventEmitter(); res.statusCode = 302; res.headers = { location: "http://127.0.0.1" }; response(res);
            res.emit("end"); req.emit("close");
          }); }; return req;
        };
        assert.equal((await sendHttps("https://example.com/hook", "{}", {})).status, 302);
      } finally { dns.lookup = lookup; https.request = request; }
    });
    process.env.HEYQUIZ_DATA_DIR = path.join(temp, "incremental");
    const records = require("../lib/records.ts");
    await writeRecord("forms", formId, owner, { id: formId, questions: [] });
    const destination = await s.saveConnection(formId, owner, defaults);
    const sent = [];
    const sender = async (_, body) => { sent.push(JSON.parse(body).responseId); return { status: 200, body: "" }; };
    await check("New submissions target only their own jobs without history scans", async () => {
      for (const id of ["first", "second", "third"]) await writeRecord("submissions", id, owner, result(id));
      const originalPage = records.recordPage, originalPages = records.recordPages, originalList = records.listRecords;
      try {
        records.recordPage = records.listRecords = () => { throw Error("unexpected scan"); };
        records.recordPages = (kind, who, options) => {
          assert.equal(kind, "integrations");
          assert.equal(who, owner);
          assert.equal(options.formId, formId);
          return originalPages(kind, who, options);
        };
        await s.dispatchSubmission(owner, formId, "second", sender);
        await s.dispatchSubmission(owner, formId, "second", sender);
        await s.dispatchSubmission("other", formId, "first", sender);
        await s.dispatchSubmission(owner, "other", "first", sender);
        assert.deepEqual(sent, ["second"]);
      } finally {
        records.recordPage = originalPage;
        records.recordPages = originalPages;
        records.listRecords = originalList;
      }
    });
    await check("Reconciliation advances with short pages, wraps for late capture and skips active leases", async () => {
      const first = await readRecord("submissions", "first");
      await s.enqueueSubmission(owner, first.payload);
      const held = await job("first", destination.id);
      await writeRecord("deliveries", held.id, owner, { ...held.payload, state: "sending", leaseUntil: Date.now() + 90000 }, held.version);
      const original = records.recordPage;
      const cursors = [];
      try {
        records.recordPage = (kind, who, options) => {
          if (kind === "submissions") {
            assert.equal(who, owner);
            assert.equal(options.formId, formId);
            assert.equal(options.contactOnly, true);
            assert.equal(options.limit, 10);
            cursors.push(options.after);
          } else if (kind === "integrations") {
            assert.equal(options.limit, 5);
            assert.equal(options.enabled, true);
          } else {
            assert.equal(kind, "deliveries");
            assert.equal(options.limit, 30);
            assert.deepEqual(options.states, ["pending", "sending"]);
            assert.ok(options.dueAt <= Date.now());
          }
          return original(kind, who, { ...options, limit: 1 });
        };
        for (let i = 0; i < 5; i++) await s.dispatch(undefined, undefined, sender);
        assert.deepEqual(sent, ["second", "third"]);
        assert.deepEqual(cursors.slice(0, 4), [undefined, "first", "second", "third"]);
        await writeRecord("submissions", "earlier", owner, result("earlier"));
        const latest = await job("first", destination.id);
        await writeRecord("deliveries", latest.id, owner, { ...latest.payload, leaseUntil: 1 }, latest.version);
        for (let i = 0; i < 6; i++) await s.dispatch(undefined, undefined, sender);
        assert.deepEqual([...sent].sort(), ["earlier", "first", "second", "third"]);
      } finally { records.recordPage = original; }
    });
    await check("Worker limits each delivery batch and resumes on the next run", async () => {
      const queued = [];
      for (let i = 0; i < 13; i++) queued.push(await s.createTest(formId, owner, destination.id));
      const deliveries = [];
      const collect = async (_, body) => { deliveries.push(JSON.parse(body).eventId); return { status: 204, body: "" }; };
      for (let attempt = 0; attempt < 4 && deliveries.length < queued.length; attempt++) {
        const run = await s.dispatch(owner, formId, collect);
        assert.ok(run.processed <= 10);
      }
      assert.deepEqual(deliveries.sort(), queued.sort());
    });
    await check("Only authorized, enabled worker calls record heartbeat and distinguish failures from successful runs", async () => {
      const Module = require("node:module"), load = Module._load;
      const scheduler = require("../lib/integrations/scheduler.ts");
      const token = "synthetic-cron-delivery-worker-secret-for-test";
      delete process.env.CRON_SECRET;
      assert.equal((await scheduler.schedulerStatus()).health, "unconfigured");
      process.env.CRON_SECRET = token;
      assert.equal((await scheduler.schedulerStatus()).cadence, "unknown");
      await writeRecord("meta", "integration-worker-auth", "system", {
        enabled: true, cadence: "minute", tokenHash: require("node:crypto").createHash("sha256").update(token).digest("hex"),
      });
      const now = Date.now, original = s.dispatch;
      let clock = now();
      try {
        Date.now = () => clock;
        Module._load = function(request, parent, main) {
          return load.call(this, request.startsWith("@/") ? path.resolve(__dirname, "..", request.slice(2)) : request, parent, main);
        };
        const { GET } = require("../app/api/integrations/dispatch/route.ts");
        const run = value => GET(new Request("http://localhost", { headers: { authorization: "Bearer " + value } }));
        assert.equal((await run("invalid")).status, 401);
        process.env.VERCEL = "1";
        process.env.VERCEL_ENV = "preview";
        assert.equal((await (await run(token)).json()).disabled, true);
        delete process.env.VERCEL;
        assert.equal(await readRecord("meta", "integration-worker-heartbeat"), null);
        assert.equal((await scheduler.schedulerStatus()).health, "unverified");
        s.dispatch = async () => ({ processed: 0, disabled: false });
        assert.equal((await run(token)).status, 200);
        const status = await scheduler.schedulerStatus();
        assert.equal(status.health, "recent");
        assert.equal(status.lastSuccessAt, clock);
        assert.equal((await scheduler.schedulerStatus(clock + 301000)).health, "overdue");
        clock += 1000;
        s.dispatch = async () => { throw Error("simulated worker failure"); };
        assert.equal((await run(token)).status, 503);
        const failed = await scheduler.schedulerStatus();
        assert.equal(failed.health, "failed");
        assert.equal(failed.lastSuccessAt, status.lastSuccessAt);
        clock += 1000;
        await scheduler.recordWorkerRun("startedAt");
        assert.equal((await scheduler.schedulerStatus(clock + 121000)).health, "interrupted");
        assert.deepEqual(Object.keys((await readRecord("meta", "integration-worker-heartbeat")).payload).sort(), ["failedAt", "startedAt", "succeededAt"]);
      } finally {
        Module._load = load;
        s.dispatch = original;
        Date.now = now;
        delete process.env.CRON_SECRET;
        delete process.env.VERCEL;
      }
    });
    console.log(JSON.stringify({ passed: checks.length, checks }, null, 2));
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
