import { requirePageUser } from "@/lib/auth";
import Link from "next/link";
import { notFound } from "next/navigation";
import { responsesPage } from "@/lib/report-pages";
import { ownedForm } from "@/lib/storage";
import { privateMetadata } from "@/lib/seo";
import WorkspaceHeader from "@/components/WorkspaceHeader";
import ResultsChart from "@/components/ResultsChart";
import ReportResponses from "@/components/ReportResponses";
import ReportTabs from "@/components/ReportTabs";

export const dynamic = "force-dynamic";
export const metadata = { ...privateMetadata, title: "Quiz report | Pippi" };

export default async function QuizReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requirePageUser(`/reports/${encodeURIComponent(id)}`);
  const form = await ownedForm(id, user.id);
  if (!form) notFound();
  const initial = await responsesPage(user.id, id);
  return <div className="pippi-app min-h-screen bg-[#f8f9f5] text-slate-900">
    <WorkspaceHeader active="reports" />
    <main className="mx-auto max-w-7xl px-5 py-7 sm:px-10 sm:py-10">
      <Link href="/reports" className="text-sm text-[#922c3b]">← All reports</Link>
      <div className="mt-5 flex flex-col items-start justify-between gap-4 sm:flex-row">
        <div className="w-full min-w-0 flex-1 sm:w-auto"><p className="pippi-eyebrow">QUIZ REPORT</p><h1 className="mt-2 text-3xl font-semibold [overflow-wrap:anywhere]">{form.title}</h1><p className="mt-2 text-sm text-slate-500">Read your results here. Quiz changes are made in the editor.</p></div>
        <div className="flex flex-wrap gap-3"><Link href={`/contacts?quiz=${encodeURIComponent(id)}`} className="hq-secondary">View contacts</Link>{form.archivedAt ? <Link href="/?archive=1" className="hq-secondary">View archive</Link> : <Link href={`/editor/${encodeURIComponent(id)}`} className="hq-secondary">Edit quiz</Link>}</div>
      </div>
      <ReportTabs key={id} analytics={<ResultsChart formId={id} />} responses={<ReportResponses archived={Boolean(form.archivedAt)} initial={initial} formId={id} />} />
    </main>
  </div>;
}
