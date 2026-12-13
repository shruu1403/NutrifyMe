import { Skeleton } from "@/components/ui/skeleton";

export default function OnboardingLoading() {
  return (
    <div
      className="mx-auto flex w-full max-w-4xl flex-col gap-6 lg:grid lg:grid-cols-[230px_1fr] lg:items-start lg:gap-8"
      aria-busy="true"
      aria-label="Loading setup"
    >
      <Skeleton className="hidden h-80 rounded-2xl lg:block" />
      <div className="flex flex-col gap-6">
        <Skeleton className="h-28 w-full rounded-2xl" />
        <Skeleton className="h-12 w-full rounded-xl" />
        <Skeleton className="h-12 w-full rounded-xl" />
        <Skeleton className="h-32 w-full rounded-2xl" />
        <div className="flex justify-between gap-3">
          <Skeleton className="h-10 w-24 rounded-xl" />
          <Skeleton className="h-10 w-28 rounded-xl" />
        </div>
      </div>
    </div>
  );
}
