"use client";

import { useState } from "react";
import { ChartColumnIncreasing } from "lucide-react";
import type { TrendPoint } from "@/lib/types";
import { formatPercent } from "@/lib/utils";

function shortDay(day: string) {
  return day.slice(5).replace("-", "/");
}

function chartCeiling(series: TrendPoint[]) {
  const peak = Math.max(0, ...series.map(point => point.questions_done));
  const step = peak > 50 ? 10 : 5;
  return Math.max(20, Math.ceil(peak / (step * 4)) * step * 4);
}

export function TrendChart({ data }: { data: TrendPoint[] }) {
  const [days, setDays] = useState(14);
  const [selected, setSelected] = useState("");
  const series = data.slice(-days);
  const current = series.find(point => point.day === selected) ?? series[series.length - 1];
  const ceiling = chartCeiling(series);

  return (
    <section aria-labelledby="practice-trend-heading" className="min-w-0 border-y-[3px] border-double py-4 sm:py-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="practice-trend-heading" className="chapter">近两周刷题趋势</h2>
        <div className="flex rounded-md border border-border p-0.5" role="group" aria-label="趋势时间范围">
          {[7, 14].map(period => (
            <button key={period} type="button" aria-pressed={days === period}
              onClick={() => { setDays(period); setSelected(""); }}
              className={"min-h-9 rounded-sm px-3 text-[13px] transition-colors " + (days === period
                ? "bg-accent font-medium text-primary"
                : "text-muted-foreground hover:bg-muted hover:text-foreground")}>
              近 {period} 天
            </button>
          ))}
        </div>
      </div>
      <div className="my-2 flex min-h-6 flex-wrap items-baseline gap-x-4 gap-y-1 text-[13px] text-muted-foreground sm:my-3 sm:text-sm" aria-live="polite">
        <span>{current ? shortDay(current.day) : "最近练习"}</span>
        {current?.questions_done ? <>
          <strong className="font-semibold text-foreground">刷题 {current.questions_done} 道</strong>
          <span>答对 {current.questions_done - current.wrong_count} 道</span>
          <span className="text-destructive">错题 {current.wrong_count} 道</span>
          {current.wrong_rate != null && <span className="flex items-baseline gap-1"><span>错题率</span><strong className="font-semibold text-foreground">{formatPercent(current.wrong_rate)}</strong></span>}
        </> : current ? <span>当天没有作答</span> : null}
      </div>
      {series.length && series.some(point => point.questions_done > 0) ? (
        <>
          <div role="group" aria-label={`近 ${days} 天每日刷题量，选择日期查看答题情况`}
            className="relative mb-7 ml-10 mr-1 mt-3 h-[130px] sm:mb-8 sm:mt-5 sm:h-[178px]">
            {[0, 1, 2, 3, 4].map(index => {
              const tick = ceiling * index / 4;
              return (
                <div key={index} className={"absolute inset-x-0 " + (index === 0 ? "border-b border-border" : "border-t border-dashed border-border/75")}
                  style={{ bottom: index * 25 + "%" }}>
                  <span className="absolute -left-11 w-8 -translate-y-1/2 text-right text-[11px] text-muted-foreground sm:text-xs">
                    {tick}
                  </span>
                </div>
              );
            })}
            <div className="absolute inset-0 flex" style={{ gap: series.length > 7 ? "clamp(2px, 0.6vw, 9px)" : "clamp(6px, 1vw, 14px)" }}>
              {series.map((point, index) => {
                const selectedDay = current?.day === point.day;
                const height = point.questions_done / ceiling * 100;
                const wrongHeight = point.questions_done
                  ? point.wrong_count / point.questions_done * height
                  : 0;
                const correctHeight = height - wrongHeight;
                return (
                  <button key={point.day} type="button" aria-pressed={selectedDay}
                    aria-label={`${point.day}${point.questions_done ? ` 错题率 ${formatPercent(point.wrong_rate)}，刷题 ${point.questions_done} 道，答对 ${point.questions_done - point.wrong_count} 道，答错 ${point.wrong_count} 道` : " 当天未练习"}`}
                    onClick={() => setSelected(point.day)}
                    onMouseEnter={() => setSelected(point.day)}
                    onFocus={() => setSelected(point.day)}
                    className="group relative flex min-w-0 flex-1 items-end justify-center rounded-t-sm focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                    {selectedDay && <span aria-hidden="true" className="absolute inset-y-0 left-1/2 border-l border-dashed border-primary/60" />}
                    {point.questions_done > 0 && <span className="relative flex h-full w-[min(78%,32px)] flex-col justify-end overflow-hidden rounded-t-[3px] transition-[filter] group-hover:brightness-110"
                      style={{ height: height + "%" }}>
                      {wrongHeight > 0 && <span className="w-full bg-destructive" style={{ height: wrongHeight + "%" }} />}
                      {correctHeight > 0 && <span className="w-full bg-primary" style={{ height: correctHeight + "%" }} />}
                    </span>}
                    <span className={"absolute left-1/2 top-full mt-2 -translate-x-1/2 whitespace-nowrap text-[10px] sm:text-[11px] " +
                      (selectedDay ? "font-semibold text-primary" : "text-muted-foreground") +
                      (series.length > 10 && index % 3 !== 0 && !selectedDay && index !== series.length - 1 ? " max-[959px]:hidden" : "") +
                      (index === series.length - 2 ? " max-[639px]:hidden" : "")}>
                      {shortDay(point.day)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
          <div className="flex flex-wrap gap-x-5 gap-y-2 text-[12px] text-muted-foreground sm:text-[13px]" aria-label="图例">
            <span className="flex items-center gap-2"><i className="size-2.5 rounded-[2px] bg-primary" aria-hidden="true" />答对</span>
            <span className="flex items-center gap-2"><i className="size-2.5 rounded-[2px] bg-destructive" aria-hidden="true" />答错</span>
          </div>
        </>
      ) : (
        <div className="flex min-h-28 items-center justify-center gap-3 text-sm text-muted-foreground sm:min-h-36">
          <ChartColumnIncreasing size={20} aria-hidden="true" />
          <span className="flex flex-wrap items-baseline justify-center gap-x-1"><span>近 {days} 天暂无练习记录</span><span className="text-[13px]">，同步练习报告后查看趋势。</span></span>
        </div>
      )}
    </section>
  );
}
