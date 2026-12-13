import Link from "next/link";
import { HomeIcon, LayoutDashboardIcon } from "lucide-react";
import { Logo } from "@/components/app/logo";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main className="flex min-h-svh flex-col items-center justify-center gap-6 px-4 py-10">
      <Logo />
      <div className="festive-panel flex w-full max-w-md flex-col items-center gap-4 rounded-2xl border-2 border-foreground bg-card p-6 text-center shadow-[4px_4px_0_0_var(--foreground)]">
        <span
          className="grid size-16 place-items-center rounded-full border-2 border-foreground/20 bg-mustard/25 text-3xl"
          aria-hidden="true"
        >
          🍽️
        </span>
        <div className="flex flex-col gap-1">
          <p className="font-heading text-5xl font-extrabold text-primary">404</p>
          <h1 className="font-heading text-xl font-extrabold">This dish isn&apos;t on the menu</h1>
          <p className="text-sm font-medium text-muted-foreground">
            The page you were looking for doesn&apos;t exist or has moved.
          </p>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <Button asChild>
            <Link href="/dashboard">
              <LayoutDashboardIcon data-icon="inline-start" aria-hidden="true" />
              Dashboard
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/">
              <HomeIcon data-icon="inline-start" aria-hidden="true" />
              Home
            </Link>
          </Button>
        </div>
      </div>
    </main>
  );
}
