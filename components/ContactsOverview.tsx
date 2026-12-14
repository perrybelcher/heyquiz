"use client";

import { useState } from "react";
import { useInterfaceVersion } from "./v2/InterfaceContext";
import "./v2/data.css";
import { useReportPage } from "@/hooks/useReportPage";
import type { ReportPage } from "@/lib/report-pages";
import Link from "next/link";
import { Users } from "lucide-react";
import type { QuizSubmissionResult } from "@/lib/schema";
import { contactResultTitle, contactScore, type ContactFilters } from "@/lib/contact-filters";
import { reportIdentity } from "@/lib/submission-reporting";

type Quiz = { id: string; title: string; archivedAt?: string };
function date(value: string) {
  return Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString("en-US", { timeZone: "UTC", dateStyle: "medium", timeStyle: "short" }) : "Date unavailable";
}

export default function ContactsOverview({ initial, quizzes, initialQuiz = "" }: { initial: ReportPage<QuizSubmissionResult>; quizzes: Quiz[]; initialQuiz?: string }) {
  const v2 = useInterfaceVersion() === "v2";
  const [query, setQuery] = useState(""), [quizId, setQuizId] = useState(initialQuiz), [consent, setConsent] = useState<ContactFilters["consent"]>("all"), [requestedPage, setRequestedPage] = useState(1);
  const editable = quizzes.filter(quiz => !quiz.archivedAt);
  const archived = new Set(quizzes.filter(quiz => quiz.archivedAt).map(quiz => quiz.id));
  const [setupQuizId, setSetupQuizId] = useState(initialQuiz || editable[0]?.id || "");
  const selectedSetupQuiz = editable.some(quiz => quiz.id === setupQuizId) ? setupQuizId : editable[0]?.id || "";
  const { page, pending, error, refresh } = useReportPage({ view: "contacts", query, consent, quizId, page: requestedPage }, initial);
  const quizTitles = new Map(quizzes.map(quiz => [quiz.id, quiz.title]));
  const clear = () => { setQuery(""); setQuizId(""); setConsent("all"); setRequestedPage(1); };
  return <main className={v2 ? "v2-data-page v2-contacts-page" : "mx-auto max-w-6xl px-5 py-7 sm:px-10 sm:py-10"}>
    <div className="flex flex-wrap items-start justify-between gap-4"><div><h1 className="text-3xl font-semibold tracking-tight">Contacts</h1><p className="mt-2 text-sm text-slate-500">Contacts collected through all your quizzes appear here. Filter by quiz to see where they came from. Repeat submissions appear separately.</p></div><button className="hq-secondary" disabled={pending} onClick={refresh}>{pending ? "Refreshing…" : "Refresh contacts"}</button></div>
    <section aria-label="Find contacts" className={v2 ? "v2-data-filters" : "mt-7 grid gap-4 rounded-2xl border border-stone-200 bg-white p-5 sm:grid-cols-3"}>
      <label className="block text-sm font-medium">Search contacts<input type="search" className="hq-input mt-2 w-full" placeholder="Name, email, phone or result…" value={query} onChange={event => { setQuery(event.target.value); setRequestedPage(1); }} /></label>
      <label className="block text-sm font-medium">Quiz<select className="hq-input mt-2 w-full" value={quizId} onChange={event => { setQuizId(event.target.value); setRequestedPage(1); }}><option value="">All quizzes</option>{quizzes.map(quiz => <option key={quiz.id} value={quiz.id}>{quiz.title}</option>)}</select></label>
      <label className="block text-sm font-medium">Marketing consent<select className="hq-input mt-2 w-full" value={consent} onChange={event => { setConsent(event.target.value as ContactFilters["consent"]); setRequestedPage(1); }}><option value="all">All contacts</option><option value="yes">Opted in</option><option value="no">Not opted in</option></select></label>
    </section>
    {error && <p role="alert" className="hq-error">{error} Refresh to try again.</p>}
    <div className="my-4 flex flex-wrap items-center justify-between gap-3"><p className="text-sm text-slate-500" role="status">{pending ? "Loading contacts…" : <>Showing {page.start}–{page.end} of {page.matching} matching contacts · {page.total} total · Dates in UTC</>}</p>{(query || quizId || consent !== "all") && <button className="text-sm font-medium text-[#922c3b] underline" onClick={clear}>Clear filters</button>}</div>
    {!error && !pending && <section aria-label="Contact directory" aria-busy={pending} className="rounded-2xl border border-stone-200 bg-white">
      {page.rows.length && v2 ? <div className="v2-data-table-scroll" role="region" aria-label="Contact responses" tabIndex={0}><table className="v2-data-table"><thead><tr><th scope="col">Contact</th><th scope="col">Quiz & result</th><th scope="col">Consent</th><th scope="col">Submitted (UTC)</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead><tbody>{page.rows.map(contact => {
        const identity = reportIdentity(contact), score = contactScore(contact);
        return <tr key={contact.id}><th scope="row"><span className="v2-data-title">{identity.label}</span>{identity.email && identity.email !== identity.label && <span className="v2-data-detail">{identity.email}</span>}{contact.contact?.phone && <span className="v2-data-detail">{contact.contact.phone}</span>}</th><td><span className="v2-data-title">{quizTitles.get(contact.formId)}</span><span className="v2-data-detail">{contactResultTitle(contact)}{score.value === null ? "" : ` · ${score.value}% ${score.label.toLowerCase()}`}</span></td><td><span className={`v2-data-status ${contact.contact?.marketingConsent === true ? "is-published" : ""}`}>{contact.contact?.marketingConsent === true ? "Opted in" : "Not opted in"}</span></td><td>{date(contact.submittedAt)}</td><td><div className="v2-data-actions"><Link href={`/reports/${encodeURIComponent(contact.formId)}`} className="v2-data-action">View report</Link>{!archived.has(contact.formId) && <Link href={`/editor/${encodeURIComponent(contact.formId)}?section=contacts`} className="v2-data-action">Manage quiz contacts</Link>}</div></td></tr>;
      })}</tbody></table></div> : page.rows.length ? <ul className="divide-y divide-stone-100">{page.rows.map(contact => {
        const identity = reportIdentity(contact), score = contactScore(contact);
        return <li key={contact.id} className="p-5 sm:p-6"><div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
          <div className="min-w-0"><h2 className="font-semibold [overflow-wrap:anywhere]">{identity.label}</h2>{identity.email && identity.email !== identity.label && <p className="mt-1 text-sm text-slate-600 [overflow-wrap:anywhere]">{identity.email}</p>}<p className="mt-2 text-sm text-slate-600 [overflow-wrap:anywhere]">{quizTitles.get(contact.formId)} · {contactResultTitle(contact)}</p><p className="mt-2 text-xs text-slate-500">{date(contact.submittedAt)} · {contact.contact?.marketingConsent === true ? "Marketing opted in" : "No marketing consent"}{score.value === null ? "" : ` · ${score.value}% ${score.label.toLowerCase()}`}</p>{contact.contact?.phone && <p className="mt-2 text-sm text-slate-600 [overflow-wrap:anywhere]">Phone: {contact.contact.phone}</p>}</div>
          <div className="flex shrink-0 flex-wrap gap-3"><Link href={`/reports/${encodeURIComponent(contact.formId)}`} className="hq-secondary">View report</Link>{!archived.has(contact.formId) && <Link href={`/editor/${encodeURIComponent(contact.formId)}?section=contacts`} className="hq-secondary">Manage quiz contacts</Link>}</div>
        </div></li>;
      })}</ul> : <div className="p-8 text-center"><Users className="mx-auto mb-3 text-slate-400" size={28} aria-hidden="true" /><h2 className="font-semibold">{page.total ? "No contacts match these filters" : "No contacts yet"}</h2><p className="mx-auto mt-2 max-w-lg text-sm text-slate-500">{page.total ? "Try another search or clear the filters." : "Visitors must submit the lead-capture form on a published quiz to appear here. Enable lead capture in each quiz and publish your changes. Preview does not save contacts."}</p>{!page.total && (editable.length ? <div className="mx-auto mt-5 flex max-w-lg flex-col items-stretch gap-3 sm:flex-row sm:items-end"><label className="flex-1 text-left text-sm font-medium">Quiz to set up<select className="hq-input mt-2 w-full" value={selectedSetupQuiz} onChange={event => setSetupQuizId(event.target.value)}>{editable.map(quiz => <option key={quiz.id} value={quiz.id}>{quiz.title}</option>)}</select></label><Link href={`/editor/${encodeURIComponent(selectedSetupQuiz)}?section=capture`} className="hq-secondary inline-flex justify-center">Set up lead capture</Link></div> : <Link href="/create" className="hq-secondary mt-5 inline-flex">Create a quiz</Link>)}{quizId && !archived.has(quizId) && <Link href={`/editor/${encodeURIComponent(quizId)}?section=capture`} className="hq-secondary mt-5 inline-flex">Edit this quiz’s lead capture</Link>}</div>}
      {page.matching > 0 && <nav aria-label="Contact pages" className="flex flex-wrap items-center justify-between gap-3 border-t border-stone-100 p-5"><p className="text-xs text-slate-500">Page {page.page} of {page.pages} · 25 per page</p><div className="flex gap-3"><button className="hq-secondary disabled:opacity-40" disabled={page.page <= 1} onClick={() => setRequestedPage(page.page - 1)}>Previous</button><button className="hq-secondary disabled:opacity-40" disabled={page.page >= page.pages} onClick={() => setRequestedPage(page.page + 1)}>Next</button></div></nav>}
    </section>}
  </main>;
}
