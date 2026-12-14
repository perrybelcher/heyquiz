"use client";
import { useCallback, useEffect, useState } from "react";
import {
  ArrowUpRight,
  Plug, Pencil, Send, Save, History, Cable,
  Check,
  Link2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Webhook,
  X,
} from "lucide-react";
import type { FormSchemaType } from "@/lib/schema";
import type {
  IntegrationDraft,
  IntegrationView,
  DeliveryJob,
} from "@/lib/integrations/schema";
import { nangoProviders, providers, isNangoProvider, type NangoProvider } from "@/lib/integrations/providers";
import MetaStudio from "./MetaStudio";
import Connections from "./Connections";
import ProviderIcon from "./ProviderIcon";
type History = Omit<DeliveryJob, "event"> & { responseId: string };
type Data = {
  connections: IntegrationView[];
  deliveries: History[];
  schedulerConfigured: boolean;
  schedulerCadence: string;
  schedulerHealth?: "unconfigured" | "unverified" | "failed" | "interrupted" | "overdue" | "recent" | "unknown";
  schedulerLastSuccessAt?: number | null;
  deliveryAllowed: boolean;
  nangoConfigured: boolean;
  configuredProviders?: NangoProvider[];
};
function RetryWorkerStatus({ data, stale }: { data: Data; stale: boolean }) {
  if (!data.deliveryAllowed) return null;
  const health = data.schedulerHealth ?? (data.schedulerConfigured ? "unverified" : "unconfigured");
  const messages = {
    unconfigured: "Scheduled retries need server setup.",
    unverified: "Worker credentials are configured. No successful retry run has been recorded.",
    interrupted: "The retry worker started but did not report completion.",
    failed: "The last retry worker run failed.",
    overdue: "The retry worker is overdue. Check the scheduler.",
    recent: "The retry worker completed a recent run.",
    unknown: "The retry worker has run. Its schedule is unknown.",
  };
  return (
    <div role="status" className={health === "recent" && !stale
      ? "rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900"
      : "rounded-xl bg-amber-50 p-3 text-sm text-amber-900"}>
      <p>{stale ? "Could not refresh retry status. Delivery history may be out of date." : messages[health]}</p>
      {data.schedulerLastSuccessAt && (
        <p>Last successful worker run <time dateTime={new Date(data.schedulerLastSuccessAt).toISOString()}>
          {new Date(data.schedulerLastSuccessAt).toLocaleString()}
        </time>.</p>
      )}
      {!stale && data.schedulerCadence === "minute" && <p>Expected every minute.</p>}
      {!stale && data.schedulerCadence === "daily" && <p>Expected daily.</p>}
      {(stale || health !== "recent") && <p>Use “Process due deliveries” to run a batch for this quiz now.</p>}
    </div>
  );
}

const empty = (provider: "webhook" | "gohighlevel"): IntegrationDraft => ({
  provider,
  name: provider === "gohighlevel" ? "GoHighLevel" : "Webhook",
  revision: 0,
  enabled: false,
  consentOnly: true,
  locationId: "",
  tags: [],
  resultTag: false,
  mappings: [],
});
const inputClass =
  "w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500";
const buttonClass =
  "inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium hover:bg-slate-50 disabled:opacity-50";
export default function IntegrationStudio({ form, onChange, onOpenCapture }: { form: FormSchemaType; onChange: (form: FormSchemaType) => void; onOpenCapture: () => void }) {
  const [data, setData] = useState<Data | null>(null),
    [draft, setDraft] = useState<IntegrationDraft | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [stale, setStale] = useState(false);
  const [testId, setTestId] = useState<string | null>(null);
  const [hubspotAttempt, setHubspotAttempt] = useState<{
    provider: NangoProvider;
    attemptId: string;
    connectLink: string;
    expiresAt: number;
  } | null>(null);
  const endpoint = `/api/forms/${form.id}/integrations`;
  const refresh = useCallback(async () => {
    const r = await fetch(endpoint),
      body = await r.json();
    if (!r.ok) throw Error(body.error || "Could not load connections.");
    setData(body);
    setStale(false);
  }, [endpoint]);
  useEffect(() => {
    refresh().catch((e) => setError(e.message));
    const timer = setInterval(() => refresh().catch(() => setStale(true)), 8000);
    return () => clearInterval(timer);
  }, [refresh]);
  function patch(change: Partial<IntegrationDraft>) {
    setDraft((d) => (d ? { ...d, ...change } : d));
  }
  async function save() {
    if (!draft) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const r = await fetch(endpoint, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...draft,
            tags: draft.tags.map((t) => t.trim()).filter(Boolean),
          }),
        }),
        b = await r.json();
      if (!r.ok) throw Error(b.error || "Could not save connection.");
      setDraft(null);
      await refresh();
      setNotice(
        b.enabled
          ? "Connection enabled for new leads. Existing contacts are not backfilled."
          : "Connection saved and paused. Send a test before enabling it.",
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed.");
    } finally {
      setBusy(false);
    }
  }
  async function action(action: "test" | "retry" | "dispatch", id?: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const r = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, id }),
        }),
        b = await r.json();
      if (!r.ok) throw Error(b.error || "Could not queue delivery.");
      setTestId(null);
      await refresh();
      setNotice("Queued. Delivery history will update automatically.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Request failed.");
    } finally {
      setBusy(false);
    }
  }
  async function hubspot(action: "start" | "finish", provider: NangoProvider = "hubspot") {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const r = await fetch(provider === "hubspot" ? `${endpoint}/hubspot` : `${endpoint}/connect`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, provider, attemptId: hubspotAttempt?.attemptId }),
      });
      const body = await r.json();
      if (!r.ok) throw Error(body.error || `Could not connect ${providers[provider].name}.`);
      if (action === "start") setHubspotAttempt({ ...body, provider });
      else if (body.connected) {
        setHubspotAttempt(null);
        setDraft(body.connection);
        await refresh();
        setNotice(
          `${providers[provider].name} connected and paused. Map your fields, send a test, then enable delivery.`,
        );
      } else
        setNotice(
          `Waiting for ${providers[provider].name} authorization. Complete the connection in the other tab, then check again.`,
        );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Connection failed.");
    } finally {
      setBusy(false);
    }
  }
  const sources = [
    ["contact.email", "Email"],
    ["contact.name", "Name"],
    ["contact.phone", "Phone"],
    ["contact.marketingConsent", "Marketing consent"],
    ["contact.recordedAt", "Consent recorded at"],
    ["contact.consentText", "Consent wording"],
    ["result.title", "Result / recommended product"],
    ["result.outcomeId", "Segment / product ID"],
    ["result.categories", "Category scores (JSON)"],
    ["score", "Legacy quiz score (%)"],
    ["applicableScore", "Applicable score (blank for non-scored results)"],
    ["quizType", "Quiz type (explicitly typed quizzes)"],
    ["responseId", "Response ID"],
    ["formId", "Quiz ID"],
    ["submittedAt", "Submitted at"],
    ...form.questions
      .filter((q) => !["password", "captcha"].includes(q.type))
      .map((q) => [`answers.${q.id}`, `Answer: ${q.title}`]),
  ];
  return (
    <main className="max-w-5xl mx-auto p-5 sm:p-10 space-y-7">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs uppercase tracking-widest text-indigo-600 font-semibold mb-2">
            From answers to action
          </p>
          <h1 className="text-3xl font-semibold tracking-tight">
            Lead integrations
          </h1>
          <p className="text-slate-500 mt-3 max-w-2xl">
            Send quiz results to the tools that power your follow-up. Choose
            what to share, test the connection, and see every delivery.
          </p>
        </div>
        <span className="flex items-center gap-2 text-xs text-slate-500 rounded-full border bg-white px-3 py-2">
          <ShieldCheck size={15} /> Credentials encrypted
        </span>
      </header>
      {error && (
        <p
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-rose-700 text-sm"
        >
          {error}
        </p>
      )}
      {notice && (
        <p
          role="status"
          className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-800 text-sm"
        >
          {notice}
        </p>
      )}
      {!form.capture?.enabled && (
        <div className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900"><p>Turn on lead capture for this quiz to collect contact details for delivery. Marketing consent stays optional.</p><button type="button" className="mt-2 font-semibold underline" onClick={onOpenCapture}>Edit lead capture</button></div>
      )}
      {data && !data.deliveryAllowed && (
        <p className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">
          Outbound delivery is disabled on preview deployments. Use local tests
          or the production app.
        </p>
      )}
      <MetaStudio form={form} onChange={onChange} onOpenCapture={onOpenCapture} />
      <p className="rounded-xl border border-stone-200 bg-stone-50 p-4 text-sm text-slate-600">Setup and a successful delivery test are required before relying on a connector. Authorization alone does not verify contact delivery. <a href="/help/integrations" target="_blank" rel="noopener" className="font-semibold underline">Connection setup guide ↗</a></p>
      <div className="grid sm:grid-cols-2 gap-4">
        {[
          {
            provider: "gohighlevel" as const,
            title: "GoHighLevel",
            copy: "Create or update contacts, map custom fields, and add segment tags.",
            icon: Link2,
          },
          {
            provider: "webhook" as const,
            title: "Webhooks",
            copy: "Send results to Zapier, Make, or your own HTTPS destination.",
            icon: Webhook,
          },
        ].map((c) => (
          <article
            key={c.provider}
            className="rounded-2xl border border-slate-200 bg-white p-6"
          >
            <div className="mb-4"><ProviderIcon provider={c.provider} /></div>
            <h2 className="text-lg font-semibold">{c.title}</h2>
            <p className="text-sm text-slate-500 mt-2 mb-5">{c.copy}</p>
            <button
              className={buttonClass}
              onClick={() => {
                setDraft(empty(c.provider));
                setError("");
                setNotice("");
              }}
            >
              <span className="flex items-center gap-2">
                <Plus size={15} /> Add connection
              </span>
            </button>
          </article>
        ))}
      </div>
      <div className="grid sm:grid-cols-2 gap-4">
        {nangoProviders.map(provider => {
          const ready = data?.configuredProviders?.includes(provider) || (provider === "hubspot" && data?.nangoConfigured);
          const attempt = hubspotAttempt?.provider === provider ? hubspotAttempt : null;
          return <section key={provider} aria-label={`${providers[provider].name} integration`} className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
            <div className="flex items-center gap-3"><ProviderIcon provider={provider} /><h2 className="text-lg font-semibold">{providers[provider].name}</h2></div>
            <p className="text-sm text-slate-500">Connect your account, map quiz results, and test contact delivery.</p>
            {!ready && <p className="text-sm text-amber-800">Server setup pending. Your administrator needs to configure Nango before this provider can connect.</p>}
            <button className={buttonClass} disabled={busy || !ready || !data?.deliveryAllowed} onClick={() => void hubspot("start", provider)}>
              <Plug size={15} aria-hidden="true" />{attempt ? "Start a new connection" : `Connect ${providers[provider].name}`}
            </button>
            {attempt && <div className="rounded-xl bg-indigo-50 p-4 space-y-3 text-sm">
              <p>Authorize your account in a new tab, then return here. The link expires in 30 minutes. No leads are sent until you enable delivery.</p>
              <div className="flex flex-wrap gap-3">
                <a className={buttonClass} href={attempt.connectLink} target="_blank" rel="noopener noreferrer"><ArrowUpRight size={15} aria-hidden="true" />Authorize {providers[provider].name} ↗</a>
                <button className={buttonClass} disabled={busy} onClick={() => void hubspot("finish", provider)}><RefreshCw size={15} aria-hidden="true" />Check connection</button>
                <button className={buttonClass} disabled={busy} onClick={() => setHubspotAttempt(null)}><X size={15} aria-hidden="true" />Dismiss</button>
              </div>
            </div>}
          </section>;
        })}
      </div>
      {draft && (
        <section
          aria-label="Connection setup"
          className="rounded-2xl border border-indigo-200 bg-white p-5 sm:p-7 space-y-5"
        >
          <div className="flex justify-between items-center">
            <h2 className="text-xl font-semibold">
              {draft.id ? "Edit" : "Connect"}{" "}
              {draft.provider === "gohighlevel"
                ? "GoHighLevel"
                : isNangoProvider(draft.provider)
                  ? providers[draft.provider].name
                  : "webhook"}
            </h2>
            <button
              aria-label="Close connection setup"
              onClick={() => setDraft(null)}
              className="p-2"
              disabled={busy}
            >
              <X size={20} />
            </button>
          </div>
          <label className="block text-sm font-medium space-y-2">
            <span>Connection name</span>
            <input
              className={inputClass}
              value={draft.name}
              onChange={(e) => patch({ name: e.target.value })}
            />
          </label>
          {draft.provider === "webhook" ? (
            <>
              <label className="block text-sm font-medium space-y-2">
                <span>Webhook URL</span>
                <input
                  type="password"
                  autoComplete="off"
                  className={inputClass}
                  value={draft.url || ""}
                  placeholder={
                    draft.id
                      ? "Saved securely — leave blank to keep"
                      : "https://hooks.example.com/…"
                  }
                  onChange={(e) => patch({ url: e.target.value || undefined })}
                />
              </label>
              <label className="block text-sm font-medium space-y-2">
                <span>Signing secret (optional)</span>
                <input
                  type="password"
                  autoComplete="new-password"
                  className={inputClass}
                  value={draft.signingSecret || ""}
                  placeholder={
                    draft.id
                      ? "Leave blank to keep the saved secret"
                      : "At least 16 characters"
                  }
                  onChange={(e) =>
                    patch({ signingSecret: e.target.value || undefined })
                  }
                />
              </label>
              <p className="text-xs text-slate-500">
                The JSON includes contact, consent, answers, result, category
                scores, and mapped fields. Campaign values collected by hidden
                questions are included in answers.
              </p>
            </>
          ) : isNangoProvider(draft.provider) ? (
            <>
              <p className="text-sm text-slate-600">{providers[draft.provider].mappingHelp}</p>
              <p className="text-xs text-slate-500">Only opted-in leads are sent. Contact delivery does not automatically subscribe people to email campaigns. Existing subscription preferences are preserved.</p>
              {draft.provider === "mailchimp" && <label className="block text-sm font-medium space-y-2">
                <span>Mailchimp audience ID</span>
                <input className={inputClass} value={draft.audienceId || ""} onChange={e => patch({ audienceId: e.target.value })} />
              </label>}
            </>
          ) : (
            <>
              <p className="text-sm text-slate-600">
                Connect directly with a sub-account private integration token.
                GoHighLevel does not use the Nango connection window.
              </p>
              <ol className="list-decimal space-y-2 pl-5 text-sm text-slate-600">
                <li>In your GoHighLevel sub-account, open Settings → Private Integrations and create a token with Contacts write access (contacts.write).</li>
                <li>Copy the Location ID from that same sub-account and paste the token below without a Bearer prefix.</li>
                <li>Save the connection, then run a synthetic test. This creates a test contact in your CRM; account workflows may run.</li>
              </ol>
              <p className="text-xs text-slate-500">A saved connection is not proof of delivery. Check the test delivery status before enabling it for real leads. Lead capture and marketing consent are required.</p>
              <label className="block text-sm font-medium space-y-2">
                <span>Location ID</span>
                <input
                  className={inputClass}
                  value={draft.locationId}
                  onChange={(e) => patch({ locationId: e.target.value })}
                />
              </label>
              <label className="block text-sm font-medium space-y-2">
                <span>Private integration token</span>
                <input
                  type="password"
                  autoComplete="new-password"
                  className={inputClass}
                  value={draft.token || ""}
                  placeholder={
                    draft.id
                      ? "Saved securely — leave blank to keep"
                      : "Paste your sub-account token"
                  }
                  onChange={(e) =>
                    patch({ token: e.target.value || undefined })
                  }
                />
              </label>
              <label className="block text-sm font-medium space-y-2">
                <span>Tags to add (comma separated)</span>
                <input
                  className={inputClass}
                  value={draft.tags.join(",")}
                  placeholder="heyquiz-lead"
                  onChange={(e) => patch({ tags: e.target.value.split(",") })}
                />
              </label>
              <label className="flex gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={draft.resultTag}
                  onChange={(e) => patch({ resultTag: e.target.checked })}
                />{" "}
                Add a heyquiz- tag using the result’s segment or product ID
              </label>
              <p className="text-xs text-slate-500">
                Existing tags and unsubscribe settings are preserved. Tags may
                trigger automations in your HighLevel account.
              </p>
            </>
          )}
          <div className="border-t pt-5 space-y-3">
            <h3 className="font-semibold">
              {draft.provider === "gohighlevel"
                ? "Custom field mapping"
                : "Additional field mapping"}
            </h3>
            <p className="text-sm text-slate-500">
              {draft.provider === "gohighlevel"
                ? "Email, name, and phone map automatically. Enter existing HighLevel custom field IDs for quiz data; use text fields for JSON category scores."
                : draft.provider === "hubspot"
                  ? "Enter existing HubSpot internal property names beginning with heyquiz_ (for example heyquiz_score or heyquiz_segment). Create these custom properties in HubSpot first. Use text properties for consent timestamps and JSON category scores."
                  : "Choose friendly names for values in the payload’s fields object."}
            </p>
            {draft.mappings.map((m, i) => (
              <div
                key={i}
                className="flex flex-wrap sm:flex-nowrap items-center gap-2"
              >
                <select
                  aria-label={`Source field ${i + 1}`}
                  className={inputClass}
                  value={m.source}
                  onChange={(e) =>
                    patch({
                      mappings: draft.mappings.map((v, n) =>
                        n === i ? { ...v, source: e.target.value } : v,
                      ),
                    })
                  }
                >
                  {sources.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
                <ArrowUpRight
                  size={16}
                  className="hidden sm:block shrink-0 text-slate-400"
                />
                <input
                  aria-label={`Destination field ${i + 1}`}
                  className={inputClass}
                  placeholder={
                    draft.provider === "gohighlevel"
                      ? "HighLevel custom field ID"
                      : "e.g. quiz_result"
                  }
                  value={m.target}
                  onChange={(e) =>
                    patch({
                      mappings: draft.mappings.map((v, n) =>
                        n === i ? { ...v, target: e.target.value } : v,
                      ),
                    })
                  }
                />
                <button
                  className="p-2"
                  aria-label={`Remove mapping ${i + 1}`}
                  onClick={() =>
                    patch({
                      mappings: draft.mappings.filter((_, n) => i !== n),
                    })
                  }
                >
                  <X size={17} />
                </button>
              </div>
            ))}
            <button
              className={buttonClass}
              onClick={() =>
                patch({
                  mappings: [
                    ...draft.mappings,
                    { source: "result.title", target: "" },
                  ],
                })
              }
            >
              Add field mapping
            </button>
          </div>
          <div className="border-t pt-5 space-y-3">
            <label className="flex gap-2 text-sm">
              <input
                type="checkbox"
                checked={draft.consentOnly}
                disabled={draft.provider !== "webhook"}
                onChange={(e) => patch({ consentOnly: e.target.checked })}
              />{" "}
              Only send leads who opt in to marketing
            </label>
            {!draft.consentOnly && (
              <p className="text-sm text-amber-800">
                The webhook will receive all captured leads, including those who
                declined marketing. Your receiving workflow must check
                marketingConsent before sending marketing.
              </p>
            )}
            <label className="flex gap-2 text-sm">
              <input
                type="checkbox"
                checked={draft.enabled}
                onChange={(e) => patch({ enabled: e.target.checked })}
              />{" "}
              Enable delivery for new leads
            </label>
            <p className="text-xs text-slate-500">
              Changes take effect when saved, independently of Publish. Existing
              contacts are not backfilled. Pending jobs from an older connection
              version require a manual retry.
            </p>
          </div>
          <div className="flex gap-3">
            <button
              disabled={busy}
              onClick={() => void save()}
              className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-2.5 text-sm font-semibold disabled:opacity-50"
            >
              <Save size={15} aria-hidden="true" />{busy ? "Saving…" : "Save connection"}
            </button>
            <button
              className={buttonClass}
              onClick={() => setDraft(null)}
              disabled={busy}
            >
              <X size={14} aria-hidden="true" /> Cancel
            </button>
          </div>
        </section>
      )}
      <section className="space-y-3">
        <h2 className="text-xl font-semibold flex items-center gap-2"><Cable size={20} aria-hidden="true" />Your connections</h2>
        {!data ? (
          <p className="text-slate-500">Loading connections…</p>
        ) : !data.connections.length ? (
          <div className="rounded-2xl border border-dashed p-7 text-sm text-slate-500">
            No destinations connected yet. Add one above, send a test, then
            enable delivery.
          </div>
        ) : (
          data.connections.map((c) => (
            <article
              key={c.id}
              className="rounded-2xl border bg-white p-5 flex flex-wrap justify-between items-center gap-4"
            >
              <div>
                <h3 className="font-semibold flex flex-wrap items-center gap-2">
                  <ProviderIcon provider={c.provider} small />{c.name}{" "}
                  <span
                    className={`ml-2 rounded-full px-2 py-1 text-xs ${c.enabled ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}
                  >
                    {c.enabled ? "Enabled" : "Paused"}
                  </span>
                </h3>
                <p className="text-xs text-slate-500 mt-2 break-all">
                  {c.destination} ·{" "}
                  {c.consentOnly ? "Opted-in leads only" : "All captured leads"}
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  className={buttonClass}
                  onClick={() => {
                    setDraft({ ...c });
                    setError("");
                  }}
                >
                  <Pencil size={14} aria-hidden="true" /> Edit
                </button>
                <button
                  className={buttonClass}
                  disabled={busy || !data.deliveryAllowed}
                  onClick={() => setTestId(c.id)}
                >
                  <Send size={14} aria-hidden="true" /> Send test
                </button>
              </div>
            </article>
          ))
        )}
      </section>
      {testId && (
        <section className="rounded-2xl border border-indigo-200 bg-indigo-50 p-5 space-y-3">
          <h3 className="font-semibold">
            Send a synthetic test to{" "}
            {data?.connections.find((c) => c.id === testId)?.name}?
          </h3>
          <p className="text-sm text-slate-600">
            This sends heyquiz-test@example.com and example answers. The destination
            will create or update that test contact, without adding campaign tags.
            Existing destination automations may still run.
          </p>
          <div className="flex gap-2">
            <button
              className={buttonClass}
              disabled={busy}
              onClick={() => action("test", testId)}
            >
              <Send size={14} aria-hidden="true" /> Send synthetic test
            </button>
            <button className={buttonClass} onClick={() => setTestId(null)}>
              <X size={14} aria-hidden="true" /> Cancel
            </button>
          </div>
        </section>
      )}
      <section className="rounded-2xl border bg-white p-5 sm:p-7 space-y-4">
        <div className="flex flex-wrap justify-between gap-3">
          <h2 className="text-xl font-semibold flex items-center gap-2"><History size={20} aria-hidden="true" />Delivery history</h2>
          <button
            className={buttonClass}
            disabled={busy || !data?.deliveryAllowed}
            onClick={() => action("dispatch")}
          >
            <span className="flex gap-2 items-center">
              <RefreshCw size={14} /> Process due deliveries
            </span>
          </button>
        </div>
        <p className="text-sm text-slate-500">
          New leads send after capture. Temporary failures get up to six attempts
          in total. Showing the latest 100 deliveries.
        </p>
        {data && <RetryWorkerStatus data={data} stale={stale} />}
        {!data?.deliveries.length ? (
          <p className="py-5 text-sm text-slate-500">
            Your tests and lead deliveries will appear here.
          </p>
        ) : (
          <div className="space-y-3">
            {data.deliveries.map((j) => (
              <article key={j.id} className="rounded-xl border p-4">
                <div className="flex flex-wrap justify-between gap-2">
                  <p className="font-medium text-sm">
                    {j.connectionName}
                    {j.test && (
                      <span className="ml-2 text-xs text-slate-500">Test</span>
                    )}
                  </p>
                  <span
                    className={`text-xs font-semibold ${j.state === "delivered" ? "text-emerald-700" : j.state === "failed" ? "text-rose-700" : "text-slate-500"}`}
                  >
                    {j.state === "delivered" && (
                      <Check size={12} className="inline mr-1" />
                    )}
                    {j.state}
                  </span>
                </div>
                <p className="text-sm text-slate-600 mt-2">{j.lastMessage}</p>
                <p className="text-xs text-slate-400 mt-2 break-all">
                  {new Date(j.createdAt).toLocaleString()} · {j.attempts}{" "}
                  attempts · {j.responseId}
                </p>
                {j.state === "pending" && (
                  <p className="text-xs text-slate-500 mt-1">
                    Eligible after {new Date(j.nextAttemptAt).toLocaleString()}
                  </p>
                )}
                {["pending", "failed"].includes(j.state) && (
                  <button
                    className={`${buttonClass} mt-3`}
                    disabled={busy || !data.deliveryAllowed}
                    onClick={() => action("retry", j.id)}
                  >
                    Retry with current connection
                  </button>
                )}
              </article>
            ))}
          </div>
        )}
      </section>
      <details className="rounded-2xl border bg-slate-50">
        <summary className="cursor-pointer p-5 text-sm font-medium">
          Workspace services
        </summary>
        <Connections />
      </details>
    </main>
  );
}
