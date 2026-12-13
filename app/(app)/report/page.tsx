import { redirect } from "next/navigation";
import { connection } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { toISODate } from "@/lib/dates";
import { PageHeader } from "@/components/app/page-header";
import { ReportView } from "@/components/report/report-view";

export const metadata = { title: "Report — NutrifyMe" };

// Per-user page (reads the session cookie): render on request, no static shell.
export const instant = false;

/** /report — daily mistake and improvement report (PRD 5.7, Day 4 Part B). */
export default async function ReportPage() {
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

  // "Today" is the user's local calendar date — computed after the request is
  // known to be dynamic, never during prerendering.
  const today = toISODate(new Date());

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        emoji="📊"
        title="Your report"
        description="What went well, what slipped, and one fix for tomorrow."
      />
      <ReportView today={today} />
    </div>
  );
}
