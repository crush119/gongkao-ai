import { Suspense } from "react";

import { Skeleton } from "@/components/ui/skeleton";
import { MistakesView } from "@/features/mistakes/mistakes-view";

export default function MistakesPage() {
  return (
    <Suspense
      fallback={
        <div className="space-y-4">
          <Skeleton className="h-8 w-32" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      }
    >
      <MistakesView />
    </Suspense>
  );
}
