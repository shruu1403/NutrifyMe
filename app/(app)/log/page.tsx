import { redirect } from "next/navigation";
import { connection } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { PageHeader } from "@/components/app/page-header";
import { LogWorkspace } from "@/components/log/log-workspace";

export const metadata = { title: "Snap — NutrifyMe" };

// Per-user page (reads the session cookie): render on request, no static shell.
export const instant = false;

/** /log — Snap | Type logging (PRD 5.6). Replaces the Day 2 placeholder. */
export default async function LogPage({
  searchParams,
}: {
  searchParams: Promise<{ type?: string }>;
}) {
  // "Now" is only used client-side; this await marks the request dynamic.
  await connection();
  const { type } = await searchParams;

  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) redirect("/login");

  const { data: profile } = await supabase
    .from("profiles")
    .select("onboarding_done")
    .eq("id", user.id)
    .maybeSingle();
  if (!profile?.onboarding_done) redirect("/onboarding");

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        emoji="📸"
        title="Snap & log your food"
        description="Photograph your plate or type what you ate — nothing is saved until you confirm."
      />
      <LogWorkspace userId={user.id} initialTab={type === "text" ? "text" : "snap"} />
    </div>
  );
}
