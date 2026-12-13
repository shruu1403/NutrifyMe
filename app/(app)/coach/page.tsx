import { redirect } from "next/navigation";
import { connection } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { PageHeader } from "@/components/app/page-header";
import { CoachChat } from "@/components/coach/coach-chat";

export const metadata = { title: "Coach — NutrifyMe" };

// Per-user page (reads the session cookie): render on request, no static shell.
export const instant = false;

/** /coach — the AI nutrition chatbot (PRD 5.8, Day 4 Part B). */
export default async function CoachPage() {
  await connection();
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: profile } = await supabase
    .from("profiles")
    .select("onboarding_done")
    .eq("id", user.id)
    .maybeSingle();
  if (!profile?.onboarding_done) redirect("/onboarding");

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        emoji="🧑‍🍳"
        title="Ask the coach"
        description="Nutrition, your logs and your plan — nothing else."
      />
      <CoachChat />
    </div>
  );
}
