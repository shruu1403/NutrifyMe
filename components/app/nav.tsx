"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BarChart3Icon,
  CalendarDaysIcon,
  CameraIcon,
  HomeIcon,
  MessageCircleIcon,
  SettingsIcon,
  TargetIcon,
} from "lucide-react";
import { cn } from "cn";
import { LogoutButton } from "@/components/auth/logout-button";
import { Logo } from "@/components/app/logo";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

/**
 * Navigation for logged-in pages (PRD 6): bottom tab bar on mobile, sidebar
 * on desktop. Active state comes from the current pathname.
 */

const SIDEBAR_LINKS = [
  { href: "/dashboard", label: "Dashboard", icon: HomeIcon },
  { href: "/plan", label: "Plan", icon: CalendarDaysIcon },
  { href: "/log", label: "Snap & log", icon: CameraIcon },
  { href: "/report", label: "Report", icon: BarChart3Icon },
  { href: "/coach", label: "Coach", icon: MessageCircleIcon },
  { href: "/targets", label: "Targets", icon: TargetIcon },
  { href: "/settings", label: "Settings", icon: SettingsIcon },
] as const;

const TAB_LINKS = [
  { href: "/dashboard", label: "Home", icon: HomeIcon },
  { href: "/plan", label: "Plan", icon: CalendarDaysIcon },
  { href: "/log", label: "Snap", icon: CameraIcon },
  { href: "/coach", label: "Coach", icon: MessageCircleIcon },
  { href: "/report", label: "Report", icon: BarChart3Icon },
] as const;

function useIsActive() {
  const pathname = usePathname();
  return (href: string) => pathname === href || pathname.startsWith(`${href}/`);
}

/** Desktop sidebar: brand, primary nav, settings and logout pinned at the bottom. */
export function SidebarNav() {
  const isActive = useIsActive();

  return (
    <aside className="sticky top-0 hidden h-svh w-64 shrink-0 flex-col border-r-2 border-sidebar-border bg-sidebar text-sidebar-foreground md:flex">
      <div className="festive-panel flex h-20 items-center border-b-2 border-sidebar-border px-5">
        <Link href="/dashboard" aria-label="NutrifyMe dashboard">
          <Logo tone="light" />
        </Link>
      </div>
      <nav className="flex flex-1 flex-col gap-1.5 p-3" aria-label="Main">
        {SIDEBAR_LINKS.map(({ href, label, icon: Icon }) => (
          <Link
            key={href}
            href={href}
            aria-current={isActive(href) ? "page" : undefined}
            className={cn(
              "flex min-h-11 items-center gap-3 rounded-xl border-2 px-3 text-sm font-semibold transition-colors",
              isActive(href)
                ? "border-sidebar-primary bg-sidebar-primary text-sidebar-primary-foreground shadow-[2px_2px_0_0_rgba(255,243,220,0.4)]"
                : "border-transparent text-sidebar-foreground/75 hover:bg-sidebar-accent hover:text-sidebar-foreground"
            )}
          >
            <Icon className="size-5" aria-hidden="true" />
            {label}
          </Link>
        ))}
      </nav>
      <div className="border-t-2 border-sidebar-border p-3">
        <LogoutButton className="w-full justify-start border-cream/40 bg-transparent text-cream hover:bg-sidebar-accent hover:text-cream" />
      </div>
    </aside>
  );
}

/** Mobile top bar: brand plus the /settings link (the tab bar has no room for it). */
export function MobileHeader() {
  return (
    <header className="sticky top-0 z-30 border-b-2 border-border bg-background/95 backdrop-blur-sm md:hidden">
      <div className="flex h-16 items-center justify-between px-4">
        <Link href="/dashboard" aria-label="NutrifyMe dashboard">
          <Logo />
        </Link>
        <Tooltip>
          <TooltipTrigger asChild>
            <Link
              href="/settings"
              aria-label="Settings"
              className="grid size-11 place-items-center rounded-xl border-2 border-foreground bg-card text-foreground shadow-[2px_2px_0_0_var(--foreground)] transition-transform active:translate-x-0.5 active:translate-y-0.5 active:shadow-none"
            >
              <SettingsIcon className="size-5" aria-hidden="true" />
            </Link>
          </TooltipTrigger>
          <TooltipContent side="bottom">Settings</TooltipContent>
        </Tooltip>
      </div>
    </header>
  );
}

/** Mobile bottom tab bar: Home, Plan, Snap, Coach, Report (PRD 6). */
export function TabBar() {
  const isActive = useIsActive();

  return (
    <nav
      aria-label="Bottom navigation"
      className="fixed inset-x-0 bottom-0 z-40 border-t-2 border-border bg-card pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      <div className="grid grid-cols-5 gap-1 px-2 py-1.5">
        {TAB_LINKS.map(({ href, label, icon: Icon }) => (
          <Link
            key={href}
            href={href}
            aria-current={isActive(href) ? "page" : undefined}
            className={cn(
              "flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-xl border-2 text-[11px] font-semibold transition-colors",
              isActive(href)
                ? "border-foreground bg-secondary text-secondary-foreground shadow-[2px_2px_0_0_var(--foreground)]"
                : "border-transparent text-muted-foreground hover:bg-muted"
            )}
          >
            <Icon className="size-5" aria-hidden="true" />
            {label}
          </Link>
        ))}
      </div>
    </nav>
  );
}
