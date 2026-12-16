"use client";

import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, PenLine, RefreshCw } from "lucide-react";
import { ErrorBanner } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api, API_BASE } from "@/lib/api";
import { queryKeys } from "@/lib/query/keys";
import { KeypointRadar } from "./keypoint-radar";
import { ModuleStatsTable } from "./module-stats-table";
import { RecentMistakes } from "./recent-mistakes";
import { PracticeSummary } from "./stat-cards";
import { TrendChart } from "./trend-chart";
import { WeaknessPanel } from "./weakness-panel";

function UploadLink() {
  return (
    <Link href="/upload" className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 sm:px-5">
      <PenLine size={16} aria-hidden="true" />录入错题
    </Link>
  );
}

function GettingStarted({ count, refresh }: { count: number; refresh: React.ReactNode }) {
  return (
    <div className="grid items-center gap-8 py-4 sm:py-10 md:grid-cols-[1.1fr_1fr] md:gap-10 lg:min-h-[min(60vh,560px)] lg:gap-20">
      <section>
        <h2 className="text-balance text-[27px] font-bold leading-snug sm:text-[34px] lg:text-[38px]">
          {count ? "温习错题" : "从第一道错题开始"}
        </h2>
        <p className="mt-4 max-w-[25em] text-pretty text-[15px] leading-[1.9] text-muted-foreground sm:text-base sm:leading-8">
          {count
            ? `错题本已收录 ${count.toLocaleString("zh-CN")} 道题。挑一道回顾解题思路，或继续录入新题。`
            : "粘贴题干、选项和答案，收进错题本。复习时，对照原题和解析，找出当时出错的那一步。"}
        </p>
        <div className="mt-6 flex flex-wrap items-center gap-5 sm:mt-8">
          <UploadLink />
          <Link href={count ? "/mistakes" : "/upload?mode=structured"} className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-primary hover:underline">
            {count ? "打开错题本" : "分项填写"}<ChevronRight size={16} aria-hidden="true" />
          </Link>
        </div>
      </section>
      <section className="rounded-sm border border-primary/20 bg-accent p-1">
        <div className="border border-primary/20 px-4 py-5 sm:px-7 sm:py-7">
          <h2 className="chapter">同步粉笔练习</h2>
          <ol className="mt-4 space-y-3 text-[15px] leading-7">
            {["在电脑上用 Chrome 安装考公 AI 插件。", "打开粉笔的练习历史或解析页。", "在插件中选择「同步至 AI 错题本」。"].map((step, i) => (
              <li key={step} className="flex gap-3"><span aria-hidden="true" className="shrink-0 font-serif font-semibold text-primary">{"一二三"[i]}</span>{step}</li>
            ))}
          </ol>
          <p className="mt-5 border-t border-primary/20 pt-4 text-sm leading-6 text-muted-foreground">
            同步练习报告后，这里会显示刷题趋势和薄弱知识点。手动录入的错题单独收在错题本里。
          </p>
          <div className="mt-2">{refresh}</div>
        </div>
      </section>
    </div>
  );
}

export function DashboardView() {
  const client = useQueryClient();
  const { data, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: queryKeys.dashboard,
    queryFn: ({ signal }) => api.dashboard(signal),
  });

  function refresh() {
    refetch();
    client.invalidateQueries({ queryKey: queryKeys.radar(1).slice(0, -1) });
    client.invalidateQueries({ queryKey: queryKeys.questions.recent });
  }

  const hasPractice = !!data && (data.total_questions > 0 || data.module_stats.length > 0);
  const refreshButton = (
    <Button type="button" variant="ghost" size={hasPractice ? "icon" : "sm"} aria-label="刷新练习数据" title="刷新练习数据"
      onClick={refresh} disabled={isFetching} className={hasPractice ? "w-10 text-muted-foreground" : "px-0 text-primary hover:bg-transparent hover:underline"}>
      <RefreshCw size={16} className={isFetching ? "animate-spin" : ""} aria-hidden="true" />
      {!hasPractice && "刷新练习数据"}
    </Button>
  );

  return (
    <>
      <h1 className="sr-only">工作台</h1>
      {isLoading && (
        <div className="space-y-6" role="status" aria-label="正在加载练习数据">
          <Skeleton className="h-20" />
          <Skeleton className="h-72" />
        </div>
      )}
      {error && <div className="mb-6">
        <ErrorBanner message={`练习数据加载失败，请检查服务连接（${API_BASE}）。${error.message}`} onRetry={refresh} />
        {!data && <div className="mt-6"><UploadLink /></div>}
      </div>}
      {data && (
        <>
          {hasPractice ? (
            <>
              <PracticeSummary data={data} actions={<>{refreshButton}<UploadLink /></>} />
              <div className="grid items-start gap-5 md:grid-cols-[minmax(0,1.8fr)_minmax(300px,1fr)] md:gap-8 xl:gap-14">
                <TrendChart data={data.trend} />
                <KeypointRadar />
              </div>
            </>
          ) : <GettingStarted count={data.notebook_wrong} refresh={refreshButton} />}
          {(hasPractice || data.notebook_wrong > 0) && <RecentMistakes count={data.notebook_wrong} />}
          {(hasPractice || data.weakest_points.length > 0) && (
            <div className="page-rule mt-6 grid gap-8 pt-6 md:mt-9 md:grid-cols-[minmax(0,1.65fr)_minmax(285px,1fr)] xl:gap-14">
              {hasPractice && <ModuleStatsTable stats={data.module_stats} total={data.total_questions} wrong={data.total_wrong} />}
              <div className="min-w-0 space-y-6 divide-y">
                {hasPractice && <WeaknessPanel hasStats={data.module_stats.length > 0} />}
                {data.weakest_points.length > 0 && <section className={hasPractice ? "pt-5" : ""}>
                  <h2 className="chapter">错题本高频标签</h2>
                  <ol className="mt-3 list-inside list-decimal space-y-3 text-sm leading-6 marker:text-muted-foreground">
                    {data.weakest_points.map((point, index) => <li key={index}>{point}</li>)}
                  </ol>
                </section>}
              </div>
            </div>
          )}
        </>
      )}
    </>
  );
}
