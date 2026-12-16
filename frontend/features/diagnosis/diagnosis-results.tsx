"use client";

import { useState } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  History,
  TriangleAlert,
  Trash2,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import type {
  BatchDiagnoseResponse,
  DiagnosisAnalysis,
  IndividualModelResult,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import type { DiagnosisRecord } from "./history-repository";

const dateTime = new Intl.DateTimeFormat("zh-CN", {
  month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
});

function ReportTime({ timestamp }: { timestamp: string }) {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return null;
  return <time dateTime={timestamp}>{dateTime.format(date)}</time>;
}

const sections = [
  ["knowledge_gaps", "知识盲区"],
  ["error_patterns", "错因分析"],
  ["improvement_plan", "提升建议"],
  ["weekly_schedule", "一周训练计划"],
] as const;

function DiagnosisContent({ data }: { data: DiagnosisAnalysis }) {
  const summary = typeof data.summary === "string" ? data.summary.trim() : "";
  const available = sections.filter(([key]) => Array.isArray(data[key]) && data[key].length);

  return (
    <div className="max-w-[42em] space-y-6 text-[15px] leading-7">
      {summary && (
        <p className="whitespace-pre-wrap" aria-label="综合分析">{summary}</p>
      )}
      {available.map(([key, title]) => (
        <section key={key}>
          <h3 className="chapter mb-2">{title}</h3>
          {key === "weekly_schedule" ? (
            <ol className="divide-y border-y">
              {data[key].map((item, i) => {
                const match = String(item).match(/^(第\s*[一二三四五六七\d]+\s*天|周[一二三四五六日天]|Day\s*\d+)[：:、，\s-]*([\s\S]+)$/i);
                return (
                  <li key={i} className="grid grid-cols-[4em_1fr] gap-x-3 py-2.5">
                    <span className="font-medium tabular-nums text-primary">
                      {match?.[1] ?? `第 ${i + 1} 天`}
                    </span>
                    <span className="min-w-0 whitespace-pre-wrap">{match?.[2] ?? String(item)}</span>
                  </li>
                );
              })}
            </ol>
          ) : (
            <ul className="list-disc space-y-1.5 pl-5 marker:text-muted-foreground">
              {data[key].map((item, i) => (
                <li key={i} className="whitespace-pre-wrap pl-1">{String(item)}</li>
              ))}
            </ul>
          )}
        </section>
      ))}
      {!summary && !available.length && (
        <p className="text-sm text-muted-foreground">没有可用的分析内容，请调整诊断要求后重试。</p>
      )}
    </div>
  );
}

function IndividualResultsSection({ results }: { results: IndividualModelResult[] }) {
  if (!results?.length) return null;
  return (
    <section className="mt-8">
      <h3 className="chapter mb-2">各模型独立分析</h3>
      <div className="divide-y border-y">
        {results.map((result, idx) => (
          <details key={idx} className="group">
            <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 rounded-sm py-2 text-sm hover:text-primary focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
              <ChevronDown
                className="h-4 w-4 shrink-0 -rotate-90 transition-transform group-open:rotate-0"
                aria-hidden="true"
              />
              <span className="min-w-0 font-medium" translate="no">
                {result.config_name || result.model_name}
                {result.config_name && result.config_name !== result.model_name && (
                  <span className="ml-2 text-[13px] text-muted-foreground">{result.model_name}</span>
                )}
              </span>
              {result.error && <span className="ml-auto shrink-0 text-destructive">分析失败</span>}
            </summary>
            <div className="pb-6 pt-2 sm:pl-6">
              {result.error
                ? <p className="text-sm text-destructive">{result.error}</p>
                : <DiagnosisContent data={result} />}
            </div>
          </details>
        ))}
      </div>
    </section>
  );
}

export function BatchResultCard({ data, module }: { data: BatchDiagnoseResponse; module: string }) {
  const Icon = data.failed ? TriangleAlert : CheckCircle2;
  return (
    <section role="status" className="flex items-start gap-3 border-t pt-5 text-sm leading-6 tabular-nums">
      <Icon className={cn("mt-0.5 h-5 w-5 shrink-0", data.failed ? "text-warning" : "text-success")} aria-hidden="true" />
      <div>
        <h2 className="chapter">{module}批量诊断完成</h2>
        {data.total === 0 ? (
          <p>当前模块没有待诊断的错题。</p>
        ) : (
          <p>
            共 {data.total.toLocaleString("zh-CN")} 道题，已完成 {data.diagnosed.toLocaleString("zh-CN")} 道。
            {data.failed > 0 && (
              <span className="text-destructive">{data.failed.toLocaleString("zh-CN")} 道失败，可再次批量诊断。</span>
            )}
          </p>
        )}
        <Link
          href={{ pathname: "/mistakes", query: { module } }}
          className="inline-flex min-h-11 items-center gap-1 rounded-sm text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring"
        >
          查看错题本
          <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
        </Link>
      </div>
    </section>
  );
}

export function DiagnosisReport({ record }: { record: DiagnosisRecord }) {
  const { data, timestamp, customPrompt, isMultiModel } = record;
  const multi = isMultiModel ? record.multiModelData : undefined;
  return (
    <article className="min-w-0 border-t pt-6 [overflow-wrap:anywhere]">
      <header className="mb-5 space-y-2">
        <h2 className="chapter text-[22px]">
          {data.module}{isMultiModel ? "多模型联合诊断报告" : "综合诊断报告"}
        </h2>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[13px] leading-6 tabular-nums text-muted-foreground">
          <ReportTime timestamp={timestamp} />
          <span>共 {data.total_wrong.toLocaleString("zh-CN")} 道错题</span>
          {data.model_used && <span translate="no">{data.model_used}</span>}
          {multi?.judge_model && <span>裁判模型 <span translate="no">{multi.judge_model}</span></span>}
        </div>
        {multi?.models_used?.length ? (
          <p className="text-[13px] leading-6 text-muted-foreground">
            参与模型 <span translate="no">{multi.models_used.join("、")}</span>
          </p>
        ) : null}
        {customPrompt && (
          <details className="group text-sm text-muted-foreground">
            <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1 rounded-sm hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
              本次诊断要求
              <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" aria-hidden="true" />
            </summary>
            <p className="whitespace-pre-wrap leading-6">{customPrompt}</p>
          </details>
        )}
      </header>
      <DiagnosisContent data={data} />
      {multi && <IndividualResultsSection results={multi.individual_results} />}
    </article>
  );
}

export interface DiagnosisHistoryProps {
  pending: boolean;
  history: DiagnosisRecord[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
  onRequestClear: () => void;
}

export function DiagnosisHistory({
  pending,
  history,
  selectedId,
  onSelect,
  onDelete,
  onRequestClear,
}: DiagnosisHistoryProps) {
  const [expanded, setExpanded] = useState(false);
  return (
    <aside className="min-w-0 border-y lg:sticky lg:top-6 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:border-y-0 lg:border-l lg:pl-6">
      <div className="flex min-h-12 items-center justify-between gap-2 lg:min-h-9">
        <h2 className="flex items-center gap-2 text-[15px] font-semibold">
          <History className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          诊断历史
          <span className="text-[13px] font-normal tabular-nums text-muted-foreground">{history.length}</span>
        </h2>
        {history.length > 0 && (
          <>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-11 px-2 text-muted-foreground lg:hidden"
              aria-expanded={expanded}
              aria-controls="report-history"
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? "收起" : "展开"}
              <ChevronDown className={cn("h-4 w-4 transition-transform", expanded && "rotate-180")} aria-hidden="true" />
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="hidden px-2 text-muted-foreground hover:text-destructive lg:inline-flex"
              onClick={onRequestClear}
            >
              清空历史
            </Button>
          </>
        )}
      </div>
      <div id="report-history" className={cn(!expanded && history.length > 0 && "hidden lg:block")}>
        <p className="mb-3 text-[13px] leading-5 text-muted-foreground">
          {history.length ? "保存在此浏览器中" : "此浏览器中暂无综合诊断记录。"}
        </p>
        <ul className="max-h-[45dvh] space-y-1 overflow-y-auto overscroll-contain lg:max-h-[calc(100dvh-120px)]">
          {history.map((record) => {
            const active = selectedId === record.id;
            return (
              <li key={record.id} className={cn(
                "flex items-center gap-1 rounded-md text-sm transition-colors",
                active ? "bg-info-soft" : "hover:bg-muted"
              )}>
                <button
                  type="button"
                  className="min-w-0 flex-1 rounded-md py-3 pl-3 text-left hover:text-primary focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  aria-current={active ? "true" : undefined}
                  disabled={pending}
                  onClick={() => {
                    setExpanded(false);
                    onSelect(record.id);
                  }}
                >
                  <span className={cn("block truncate font-medium", active && "text-info")}>
                    {record.module}
                    {record.isMultiModel && <span className="ml-2 text-xs">多模型</span>}
                  </span>
                  <span className="mt-1 flex flex-wrap gap-x-2 text-[13px] tabular-nums text-muted-foreground">
                    <ReportTime timestamp={record.timestamp} />
                    <span>{record.data.total_wrong.toLocaleString("zh-CN")} 题</span>
                  </span>
                  {record.customPrompt && (
                    <span className="mt-1 block truncate text-[13px] text-muted-foreground">{record.customPrompt}</span>
                  )}
                </button>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  title="删除这条记录"
                  aria-label={`删除${record.module}诊断记录`}
                  className="h-11 w-11 shrink-0 text-muted-foreground hover:text-destructive focus-visible:ring-inset"
                  onClick={() => onDelete(record.id)}
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </Button>
              </li>
            );
          })}
        </ul>
        {history.length > 0 && (
          <Button type="button" variant="ghost" className="my-1 h-11 text-destructive lg:hidden" onClick={onRequestClear}>
            清空本机历史
          </Button>
        )}
      </div>
    </aside>
  );
}
