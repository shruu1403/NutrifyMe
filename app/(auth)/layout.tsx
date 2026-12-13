import Link from "next/link";
import { Logo } from "@/components/app/logo";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-svh items-center justify-center px-4 py-8 sm:py-12">
      <div className="grid w-full max-w-4xl overflow-hidden rounded-3xl border-2 border-foreground bg-card shadow-[6px_6px_0_0_var(--foreground)] md:grid-cols-[1.05fr_1fr]">
        {/* Desktop-only brand panel — the landing page itself is out of scope. */}
        <aside className="festive-panel hidden flex-col justify-between gap-8 border-r-2 border-foreground/20 bg-linear-to-br from-secondary/30 via-card to-primary/10 p-8 md:flex">
          <Link href="/" aria-label="NutrifyMe home">
            <Logo />
          </Link>
          <div className="flex flex-col gap-3">
            <p className="w-fit rounded-full border-2 border-foreground/20 bg-card px-3 py-1 text-[11px] font-bold tracking-wide uppercase">
              Indian food, real life
            </p>
            <h2 className="font-heading text-3xl leading-tight font-extrabold">
              Eat well,
              <br />
              the desi way.
            </h2>
            <p className="max-w-xs text-sm font-medium text-muted-foreground">
              Personalised 7-day meal plans, snap-based logging and a coach that
              actually knows your kitchen.
            </p>
          </div>
          <div className="flex gap-3 text-3xl" aria-hidden="true">
            <span>🍛</span>
            <span>🥗</span>
            <span>🫓</span>
          </div>
        </aside>

        <div className="flex flex-col gap-6 p-6 sm:p-8">
          <Link href="/" className="md:hidden" aria-label="NutrifyMe home">
            <Logo />
          </Link>
          {children}
        </div>
      </div>
    </div>
  );
}
