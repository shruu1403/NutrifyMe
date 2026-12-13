import { Skeleton } from "@/components/ui/skeleton";

export default function SettingsLoading() {
  return (
    <div className="flex flex-col gap-5" aria-busy="true" aria-label="Loading settings">
      <Skeleton className="h-24 w-full rounded-2xl" />
      <Skeleton className="h-[520px] w-full rounded-2xl" />
      <Skeleton className="h-64 w-full rounded-2xl" />
      <Skeleton className="h-36 w-full rounded-2xl" />
    </div>
  );
}
