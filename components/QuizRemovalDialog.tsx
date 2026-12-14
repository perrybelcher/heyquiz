"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { FormSchemaType } from "@/lib/schema";

export default function QuizRemovalDialog({ form, onCancel, onComplete }: {
  form: FormSchemaType;
  onCancel: () => void;
  onComplete: (archived: FormSchemaType | null) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [removed, setRemoved] = useState(0);
  const permanent = Boolean(form.archivedAt);
  const title = form.title.trim() || form.id;
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  async function confirm() {
    if (busy || (permanent && confirmation !== title)) return;
    setBusy(true);
    setError("");
    try {
      const url = "/api/forms/" + form.id;
      if (!permanent) {
        const response = await fetch(url, { method: "PATCH", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "archive", revision: form.revision }) });
        const data = await response.json();
        if (!response.ok || data.id !== form.id || !data.archivedAt) throw new Error(data.error || "Refresh your library to check this quiz.");
        onComplete(data);
        return;
      }
      for (;;) {
        const response = await fetch(url + "?mode=permanent", { method: "DELETE", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ archivedAt: form.archivedAt, confirmation }) });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Deletion interrupted.");
        if (data.done === true) { onComplete(null); return; }
        if (!Number.isSafeInteger(data.removed) || data.removed <= 0) throw new Error("Deletion interrupted.");
        setRemoved(value => value + data.removed);
      }
    } catch (cause) {
      setError((cause instanceof Error ? cause.message : "The request was interrupted.") + " Refresh your library to check the status.");
      setBusy(false);
    }
  }
  return <dialog ref={ref} aria-labelledby="removal-title" onCancel={event => {event.preventDefault(); if (!busy) onCancel();}}
    className="m-auto w-[min(92vw,30rem)] rounded-2xl bg-white p-6 text-slate-900 backdrop:bg-black/40">
    <h2 id="removal-title" className="text-xl font-semibold">{permanent ? "Permanently delete this quiz?" : "Archive this quiz?"}</h2>
    <p className="mt-3 font-medium [overflow-wrap:anywhere]">{title}</p>
    {permanent ? <>
      <p className="my-3 text-sm">This permanently removes the quiz, attempts, responses, contacts collected by this quiz, respondent uploads and private reports. You cannot undo it. Shared assets, experiment history and copies already sent to other services remain.</p>
      {!form.deletionStartedAt && <Link className="underline" href={"/reports/" + form.id}>Review or export responses first</Link>}
      <label className="mt-4 block text-sm">Type the quiz title to confirm
        <input className="hq-input mt-2 w-full" autoComplete="off" disabled={busy} value={confirmation} onChange={event => setConfirmation(event.target.value)} />
      </label>
    </> : <p className="my-3 text-sm">New starts and embeds will close. A/B tests using this quiz will stop accepting visitors. Existing sessions can finish. Responses, contacts and private report links stay available. Restore it as a draft whenever you like.</p>}
    {error && <p role="alert" className="hq-error mt-3">{error}</p>}
    {busy && permanent && <p role="status" className="mt-3 text-sm">Deleting… {removed} records removed. Keep this window open.</p>}
    <div className="mt-5 flex flex-wrap justify-end gap-3">
      <button className="hq-secondary" disabled={busy} onClick={onCancel}>Cancel</button>
      <button className="hq-primary" disabled={busy || (permanent && confirmation !== title)} onClick={() => void confirm()}>
        {permanent ? "Delete permanently" : "Archive quiz"}
      </button>
    </div>
  </dialog>;
}
