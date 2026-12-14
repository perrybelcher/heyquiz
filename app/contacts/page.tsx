import { requirePageUser } from "@/lib/auth";
import { notFound } from "next/navigation";
import { getAllForms } from "@/lib/storage";
import { contactsPage } from "@/lib/report-pages";
import { privateMetadata } from "@/lib/seo";
import WorkspaceHeader from "@/components/WorkspaceHeader";
import ContactsOverview from "@/components/ContactsOverview";

export const dynamic = "force-dynamic";
export const metadata = { ...privateMetadata, title: "Contacts | Pippi" };

export default async function ContactsPage({ searchParams }: { searchParams: Promise<{ quiz?: string | string[] }> }) {
  const user = await requirePageUser("/contacts");
  const [forms, params] = await Promise.all([getAllForms(user.id), searchParams]);
  const ids = new Set(forms.map(form => form.id));
  const selected = typeof params.quiz === "string" ? params.quiz : "";
  if (selected && !ids.has(selected)) notFound();
  const initial = await contactsPage(user.id, ids, selected);
  return <div className="pippi-app min-h-screen bg-[#f8f9f5] text-slate-900"><WorkspaceHeader active="contacts" /><ContactsOverview key={selected} initial={initial} quizzes={forms.map(({ id, title, archivedAt }) => ({ id, title, archivedAt }))} initialQuiz={selected} /></div>;
}
