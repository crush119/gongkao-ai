"use client";

import { useMutation } from "@tanstack/react-query";
import { CalendarDays } from "lucide-react";

import { ErrorBanner } from "@/components/shared/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";

export function WeaknessPanel({ hasStats }: { hasStats: boolean }) {
  const mutation = useMutation({
    mutationFn: () => api.weakness(),
  });

  return (
    <section>
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
        <h2 className="chapter">一周复习计划</h2>
        <Button
          type="button"
          size="sm"
          variant={mutation.data ? "outline" : "secondary"}
          disabled={!hasStats || mutation.isPending}
          onClick={() => mutation.mutate()}
        >
          <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />
          {mutation.isPending
            ? "分析中…"
            : mutation.data
            ? "重新生成"
            : "AI 生成计划"}
        </Button>
      </div>
      <div className="space-y-4">
        {!mutation.data && !mutation.isPending && (
          <p className="text-sm text-muted-foreground">
            {hasStats ? "根据各模块错题率和用时分析薄弱项，安排每天的复习重点。" : "暂无练习统计，等待同步练习报告。"}
          </p>
        )}

        {mutation.isPending && (
          <div className="space-y-2.5" aria-live="polite">
            <Skeleton className="h-4 w-44" />
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        )}

        {mutation.error && <ErrorBanner message={mutation.error.message} />}

        {mutation.data && !mutation.isPending && (
          <div className="space-y-4">
            {mutation.data.weakest_modules.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-muted-foreground">
                  优先攻克：
                </span>
                {mutation.data.weakest_modules.map((mod) => (
                  <Badge key={mod} variant="destructive">
                    {mod}
                  </Badge>
                ))}
              </div>
            )}

            {mutation.data.summary && (
              <div>
                <p className="max-w-prose whitespace-pre-wrap text-sm leading-7 text-foreground/90">
                  {mutation.data.summary}
                </p>
              </div>
            )}

            {mutation.data.weekly_plan.length > 0 && (
              <div className="space-y-2">
                <div className="text-sm font-semibold text-primary">
                  一周提分安排
                </div>
                <ol className="space-y-2 text-sm leading-relaxed">
                  {mutation.data.weekly_plan.map((item, idx) => (
                    <li
                      key={idx}
                      className="flex items-start gap-2.5 border-t py-2"
                    >
                      <span className="mt-0.5 w-5 shrink-0 font-semibold text-primary">
                        {idx + 1}
                      </span>
                      <span className="text-foreground/90">{item}</span>
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
