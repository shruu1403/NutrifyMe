import { Skeleton } from "@/components/ui/skeleton";

export default function ReportLoading() {
  return (
    <div className="flex flex-col gap-5" aria-busy="true" aria-label="Loading report">
      <Skeleton className="h-24 w-full rounded-2xl" />
      <Skeleton className="h-10 w-56 rounded-xl" />
      <Skeleton className="h-44 w-full rounded-2xl" />
      <Skeleton className="h-36 w-full rounded-2xl" />
      <Skeleton className="h-36 w-full rounded-2xl" />
    </div>
  );
}
