"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ListOrdered, Radar } from "lucide-react";
import { ErrorBanner } from "@/components/shared/empty-state";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { queryKeys } from "@/lib/query/keys";
import { cn, formatPercent } from "@/lib/utils";
import type { KeypointStat } from "@/lib/types";

function SpiderChart({ points, active }: { points: KeypointStat[]; active: number }) {
  function xy(index: number, rate: number) {
    const a = 2 * Math.PI * index / points.length;
    return [128 + 98 * rate * Math.sin(a), 128 - 98 * rate * Math.cos(a)];
  }
  return (
    <svg role="img" aria-label="知识点正确率雷达图，序号对应下方列表" viewBox="0 0 256 256" className="mx-auto w-full max-w-[240px]">
      {[0.25, 0.5, 0.75, 1].map(r => (
        <polygon key={r} points={points.map((_, i) => xy(i, r).join(",")).join(" ")} stroke="hsl(var(--input))" fill="none" />
      ))}
      {points.map((p, i) => {
        const [x, y] = xy(i, 1.16);
        return <g key={p.name}>
          <line x1={128} y1={128} x2={xy(i, 1)[0]} y2={xy(i, 1)[1]} stroke="hsl(var(--border))" />
          <text x={x} y={y + 4} textAnchor="middle" className={cn("text-sm", i === active ? "fill-primary font-bold" : "fill-muted-foreground")}>{i + 1}</text>
        </g>;
      })}
      <polygon points={points.map((p, i) => xy(i, p.accuracy).join(",")).join(" ")} fill="hsl(var(--primary)/0.12)" stroke="hsl(var(--primary))" strokeWidth="2" />
      {points.map((p, i) => (
        <circle key={p.name} cx={xy(i, p.accuracy)[0]} cy={xy(i, p.accuracy)[1]} r={i === active ? 6 : 3} className="fill-primary" />
      ))}
    </svg>
  );
}

export function KeypointRadar() {
  const [minimum, setMinimum] = useState(1);
  const [radar, setRadar] = useState(false);
  const [active, setActive] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: queryKeys.radar(minimum),
    queryFn: ({ signal }) => api.radar(minimum, signal),
  });
  const shown = data?.keypoints.slice(0, 8) ?? [];
  const showChart = radar && shown.length >= 3;
  return (
    <section className="min-w-0 border-t pt-3 md:border-l md:border-t-0 md:pl-6 md:pt-0 xl:pl-9">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="chapter">薄弱知识点</h2>
        <div className="flex items-center gap-1">
          <Select name="min_questions" autoComplete="off" aria-label="最少答题数量" value={minimum} onChange={e => { setMinimum(Number(e.target.value)); setActive(0); }} className="h-9 w-auto border-transparent px-1 text-[13px] text-muted-foreground">
            {[1, 3, 5].map(n => <option key={n} value={n}>≥ {n} 题</option>)}
          </Select>
          <button type="button" onClick={() => setRadar(!radar)} disabled={shown.length < 3}
            aria-label={showChart ? "查看排名" : "查看雷达图"}
            title={shown.length < 3 ? "雷达图至少需要三个知识点" : showChart ? "查看排名" : "查看雷达图"}
            className="flex size-10 items-center justify-center rounded-md text-primary transition-colors hover:bg-accent disabled:text-muted-foreground">
            {showChart ? <ListOrdered size={19} aria-hidden="true" /> : <Radar size={19} aria-hidden="true" />}
          </button>
        </div>
      </div>
      {isLoading ? <Skeleton className="mt-4 h-52" /> : error ? (
        <ErrorBanner message={error.message} onRetry={() => refetch()} />
      ) : !shown.length ? (
        <p className="py-10 text-center text-sm text-muted-foreground">
          {minimum > 1 ? "暂无符合条件的知识点，可降低最少答题数。" : "暂无知识点数据，等待同步练习报告。"}
        </p>
      ) : (
        <>
          {showChart && <SpiderChart points={shown} active={active} />}
          <div className="mb-1 mt-3 flex justify-between text-[13px] text-muted-foreground"><span>知识点</span><span>正确率</span></div>
          <ol className="divide-y">
            {shown.slice(0, showChart || expanded ? 8 : 4).map((point, i) => {
              const row = <>
                <span className="text-[13px] text-muted-foreground">{i + 1}</span>
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{point.name}</span>
                  <span className="block text-xs leading-5 text-muted-foreground">
                    {point.module && point.module + "　"}{point.correct_count}/{point.question_count} 题　均用时 {Math.round(point.avg_time)} 秒
                  </span>
                </span>
                <span className={cn("font-medium", point.accuracy < 0.6 ? "text-destructive" : "text-success")}>{formatPercent(point.accuracy, 0)}</span>
              </>;
              const style = "flex w-full items-center gap-3 py-2 text-left text-sm";
              return (
                <li key={point.name}>
                  {showChart ? (
                    <button className={cn(style, "rounded-sm px-2 transition-colors", i === active && "bg-accent")} aria-pressed={i === active} type="button" onClick={() => setActive(i)} onMouseEnter={() => setActive(i)} onFocus={() => setActive(i)}>{row}</button>
                  ) : <div className={style}>{row}</div>}
                </li>
              );
            })}
          </ol>
          {!showChart && shown.length > 4 && (
            <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)} className="min-h-10 text-[13px] font-medium text-primary hover:underline">
              {expanded ? "收起" : `查看前 ${shown.length} 项`}
            </button>
          )}
        </>
      )}
    </section>
  );
}
