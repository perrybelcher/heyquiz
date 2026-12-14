import CreatorInterface from "@/components/CreatorInterface";
import { publicMetadata, homeTitle, homeDescription, privateMetadata } from "@/lib/seo";
import { getAllForms } from "@/lib/storage";
import { currentUser } from "@/lib/auth";
import SalesPage from "@/components/SalesPage";
import Dashboard from "@/components/Dashboard";
export async function generateMetadata() {
  return await currentUser() ? { ...privateMetadata, title: "Your workspace | Pippi" } : publicMetadata(homeTitle, homeDescription, "/");
}
// Resolve the session per request; never cache one user’s workspace as public HTML.
export const dynamic = "force-dynamic";
export default async function HomePage({ searchParams }: { searchParams: Promise<{ archive?: string }> }) {
  const user = await currentUser();
  // The public introduction shares this URL, while existing users keep their dashboard.
  if (!user) return <SalesPage />;
  return <CreatorInterface><Dashboard showArchive={(await searchParams).archive === "1"} initialForms={await getAllForms(user.id)} /></CreatorInterface>;
}
