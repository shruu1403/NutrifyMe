import { MobileHeader, SidebarNav, TabBar } from "@/components/app/nav";
import { PageTransition } from "@/components/motion/page-transition";
import { TooltipProvider } from "@/components/ui/tooltip";

/**
 * Shell for logged-in pages (PRD 6): sidebar on desktop, top bar + bottom
 * tab bar on mobile. Content area keeps room for the fixed tab bar.
 */
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <TooltipProvider>
      <div className="flex min-h-svh">
        <SidebarNav />
        <div className="flex min-w-0 flex-1 flex-col">
          <MobileHeader />
          <main className="mx-auto w-full max-w-3xl flex-1 px-4 pb-28 pt-6 md:pb-12 md:pt-8">
            <PageTransition>{children}</PageTransition>
          </main>
          <footer className="border-t-2 border-border/70 bg-card/50 py-4">
            <p className="mx-auto max-w-3xl px-4 text-center text-xs font-medium text-muted-foreground">
              NutrifyMe gives general food guidance, not medical advice.
            </p>
          </footer>
          <TabBar />
        </div>
      </div>
    </TooltipProvider>
  );
}
