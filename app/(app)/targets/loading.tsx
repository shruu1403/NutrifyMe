import { Skeleton } from "@/components/ui/skeleton";

export default function TargetsLoading() {
  return (
    <div className="flex flex-col gap-5" aria-busy="true" aria-label="Loading targets">
      <Skeleton className="h-24 w-full rounded-2xl" />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Skeleton className="col-span-2 h-32 rounded-2xl sm:col-span-1" />
        <Skeleton className="h-32 rounded-2xl" />
        <Skeleton className="h-32 rounded-2xl" />
        <Skeleton className="h-32 rounded-2xl" />
        <Skeleton className="h-32 rounded-2xl" />
      </div>
      <Skeleton className="h-64 w-full rounded-2xl" />
    </div>
  );
}
