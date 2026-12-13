"use client";

import Link from "next/link";
import { useEffect } from "react";
import { RotateCcwIcon } from "lucide-react";
import { Logo } from "@/components/app/logo";
import { Button } from "@/components/ui/button";

/**
 * Route-level error boundary. This Next.js version passes `retry` (not
 * `reset`) — call it to re-render the failed segment.
 */
export default function AppError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="flex min-h-svh flex-col items-center justify-center gap-6 px-4 py-10">
      <Logo />
      <div className="festive-panel flex w-full max-w-md flex-col items-center gap-4 rounded-2xl border-2 border-foreground bg-card p-6 text-center shadow-[4px_4px_0_0_var(--foreground)]">
        <span
          className="grid size-16 place-items-center rounded-full border-2 border-foreground/20 bg-tomato/15 text-3xl"
          aria-hidden="true"
        >
          😵‍💫
        </span>
        <div className="flex flex-col gap-1">
          <h1 className="font-heading text-2xl font-extrabold">Something burnt in the kitchen</h1>
          <p className="text-sm font-medium text-muted-foreground">
            An unexpected error stopped this page. Your data is safe — please try again.
          </p>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <Button type="button" onClick={retry}>
            <RotateCcwIcon data-icon="inline-start" aria-hidden="true" />
            Try again
          </Button>
          <Button asChild variant="outline">
            <Link href="/dashboard">Back to dashboard</Link>
          </Button>
        </div>
      </div>
    </main>
  );
}
