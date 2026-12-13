import { LoginForm } from "@/components/auth/login-form";

export const metadata = { title: "Log in — NutrifyMe" };

// Reads searchParams (the ?next= return path): render on request.
export const instant = false;

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string }>;
}) {
  const params = await searchParams;

  // Only allow relative paths to avoid open redirects.
  const next =
    params.next && params.next.startsWith("/") && !params.next.startsWith("//")
      ? params.next
      : undefined;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="font-heading text-2xl font-extrabold">Welcome back 👋</h1>
        <p className="text-sm font-medium text-muted-foreground">
          Log in to see your plan and today&apos;s progress.
        </p>
      </div>

      {params.error === "auth" && (
        <p className="rounded-xl border-2 border-mustard/60 bg-mustard/15 px-3 py-2 text-sm font-semibold text-navy">
          Sign-in didn&apos;t complete. Please try again.
        </p>
      )}

      <LoginForm next={next} />
    </div>
  );
}
