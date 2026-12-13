import Link from "next/link";
import { Button } from "@/components/ui/button";

export default function Home() {
  return (
    <div className="flex min-h-svh flex-col items-center justify-center px-4 py-16">
      <div className="flex w-full max-w-md flex-col items-center gap-6 text-center">
        <h1 className="text-4xl font-bold tracking-tight">NutrifyMe</h1>
        <p className="text-lg text-muted-foreground">
          Your AI nutrition coach that learns what you eat and fixes what you miss.
        </p>
        <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
          <Button asChild size="lg" className="w-full sm:w-auto">
            <Link href="/signup">Get Started</Link>
          </Button>
          <Button asChild variant="outline" size="lg" className="w-full sm:w-auto">
            <Link href="/login">Log in</Link>
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          NutrifyMe gives general food guidance, not medical advice.
        </p>
      </div>
    </div>
  );
}
