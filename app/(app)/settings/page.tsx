import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { PageHeader } from "@/components/app/page-header";
import { ProfileForm } from "@/components/settings/profile-form";
import { ConditionsForm } from "@/components/settings/conditions-form";
import { DangerZone } from "@/components/settings/danger-zone";
import { LogoutButton } from "@/components/auth/logout-button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export const metadata = { title: "Settings — NutrifyMe" };

// Per-user page (reads the session cookie): render on request, no static shell.
export const instant = false;

export default async function SettingsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/login");

  const { data: profile } = await supabase
    .from("profiles")
    .select(
      "name, age, gender, height_cm, weight_kg, goal, activity_level, diet_type, region, meals_per_day, allergies, disliked_foods, budget, confirmed_conditions, onboarding_done"
    )
    .eq("id", user.id)
    .maybeSingle();

  if (!profile?.onboarding_done) redirect("/onboarding");

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        emoji="⚙️"
        title="Settings"
        description="Your body, your conditions and your account."
      />

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <span aria-hidden="true">👤</span> Profile
          </CardTitle>
          <CardDescription>
            Changes recalculate your targets automatically.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ProfileForm profile={profile} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <span aria-hidden="true">🩺</span> Lab-confirmed conditions
          </CardTitle>
          <CardDescription>
            Affects food suggestions in future plans, reports and coach answers.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ConditionsForm initial={profile.confirmed_conditions ?? []} />
        </CardContent>
      </Card>

      <Card className="border-destructive/40">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-destructive">
            <span aria-hidden="true">⚠️</span> Danger zone
          </CardTitle>
          <CardDescription>
            Permanently deletes your profile, plans, logs, photos and chats.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <DangerZone />
        </CardContent>
      </Card>

      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-3 py-4">
          <div className="flex flex-col gap-0.5">
            <p className="text-sm font-semibold">Signed in</p>
            <p className="text-xs text-muted-foreground">{user.email}</p>
          </div>
          <LogoutButton />
        </CardContent>
      </Card>

      <p className="text-center text-xs text-muted-foreground">
        NutrifyMe gives general food guidance, not medical advice.
      </p>
    </div>
  );
}
