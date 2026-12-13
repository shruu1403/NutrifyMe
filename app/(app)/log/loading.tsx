import { Skeleton } from "@/components/ui/skeleton";

export default function LogLoading() {
  return (
    <div className="flex flex-col gap-5" aria-busy="true" aria-label="Loading logging workspace">
      <Skeleton className="h-24 w-full rounded-2xl" />
      <Skeleton className="h-11 w-full rounded-xl" />
      <Skeleton className="h-72 w-full rounded-2xl" />
      <div className="flex flex-col gap-2">
        <Skeleton className="h-5 w-28" />
        <Skeleton className="h-20 w-full rounded-2xl" />
        <Skeleton className="h-20 w-full rounded-2xl" />
      </div>
    </div>
  );
}
