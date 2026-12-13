import { Skeleton } from "@/components/ui/skeleton";

export default function CoachLoading() {
  return (
    <div className="flex flex-col gap-5" aria-busy="true" aria-label="Loading coach">
      <Skeleton className="h-24 w-full rounded-2xl" />
      <div className="flex items-center justify-between gap-2">
        <Skeleton className="h-7 w-52 rounded-full" />
        <Skeleton className="h-9 w-24 rounded-xl" />
      </div>
      <Skeleton className="h-80 w-full rounded-2xl" />
      <Skeleton className="h-10 w-full rounded-xl" />
    </div>
  );
}
