import { requirePageUser } from "@/lib/auth";
import { getAllForms } from "@/lib/storage";
import { privateMetadata } from "@/lib/seo";
import WorkspaceHeader from "@/components/WorkspaceHeader";
import ReportsOverview from "@/components/ReportsOverview";
import { reportsPage } from "@/lib/report-pages";

export const dynamic = "force-dynamic";
export const metadata = { ...privateMetadata, title: "Reports | Pippi" };

export default async function ReportsPage() {
  const user = await requirePageUser("/reports");
  const initial = await reportsPage(user.id, await getAllForms(user.id));
  return <div className="pippi-app min-h-screen bg-[#f8f9f5] text-slate-900"><WorkspaceHeader active="reports" /><ReportsOverview initial={initial} /></div>;
}
