"use client";
import { useCallback, useEffect, useState } from "react";

// Keep search terms (including contact details) out of URLs and browser history.
async function request(body: string, signal?: AbortSignal) {
  const response = await fetch("/api/report-pages", {
    method: "POST", cache: "no-store", signal, headers: { "Content-Type": "application/json" }, body,
  });
  if (!response.ok) throw new Error((await response.json()).error || "Could not load this page.");
  return response;
}

export async function downloadReport(body: object, filename: string) {
  const response = await request(JSON.stringify({ ...body, csv: true }));
  if (!response.headers.get("content-type")?.startsWith("text/csv")) throw Error("CSV unavailable.");
  const url = URL.createObjectURL(await response.blob());
  const anchor = document.createElement("a");
  anchor.href = url; anchor.download = filename;
  document.body.appendChild(anchor); anchor.click(); anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function useReportPage<T>(body: object, initial: T, enabled = true, serverRendered = true) {
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision(n => n + 1), []);
  const serialized = JSON.stringify(body);
  const key = revision + ":" + serialized;
  const [state, setState] = useState({ key: serverRendered ? key : "", data: initial, error: "" });
  const pending = enabled && key !== state.key;
  useEffect(() => {
    if (!pending) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const result = await request(serialized, controller.signal);
        const data = await result.json();
        if (!Array.isArray(data?.rows) || !Number.isSafeInteger(data.total) || !Number.isSafeInteger(data.matching))
          throw Error("The page could not be read. Please refresh.");
        if (!controller.signal.aborted) setState({ key, data, error: "" });
      } catch (reason) {
        if (!controller.signal.aborted) setState(old => ({ ...old, key, error: reason instanceof Error ? reason.message : "Could not load this page." }));
      }
    }, 140);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [pending, key, serialized]);
  return { page: state.data, pending, error: pending ? "" : state.error, refresh, revision };
}
