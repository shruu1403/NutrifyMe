import { createClient } from "@/lib/supabase/server";
import { OnboardingWizard } from "@/components/onboarding/wizard";

export const metadata = { title: "Set up your profile — NutrifyMe" };

// Per-user page (reads the session cookie): render on request, no static shell.
export const instant = false;

export default async function OnboardingPage() {
  // The signup trigger creates the profile row; prefill the name it generated.
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  let defaultName: string | undefined;
  if (user) {
    const { data: profile } = await supabase
      .from("profiles")
      .select("name")
      .eq("id", user.id)
      .maybeSingle();
    defaultName = profile?.name ?? undefined;
  }

  return <OnboardingWizard defaultName={defaultName} />;
}
