"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import {
  ArrowUpRight,
  ChartNoAxesCombined,
  ChevronDown,
  Layers,
  LoaderCircle,
  Settings2,
  X,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { queryKeys } from "@/lib/query/keys";
import { FILTER_MODULES } from "@/lib/types";
import { cn } from "@/lib/utils";

export interface DiagnosisControlsProps {
  selectedModule: string;
  customPrompt: string;
  useMultiModel: boolean;
  enabledModelCount: number;
  pendingMode: "module" | "batch" | null;
  onModuleChange: (module: string) => void;
  onCustomPromptChange: (value: string) => void;
  onUseMultiModelChange: (checked: boolean) => void;
  onRunModule: () => void;
  onRunBatch: () => void;
  onCancel: () => void;
}

export function DiagnosisControls({
  selectedModule,
  customPrompt,
  useMultiModel,
  enabledModelCount,
  pendingMode,
  onModuleChange,
  onCustomPromptChange,
  onUseMultiModelChange,
  onRunModule,
  onRunBatch,
  onCancel,
}: DiagnosisControlsProps) {
  const [editing, setEditing] = useState(false);
  const multiModelAvailable = enabledModelCount >= 2;
  const multi = multiModelAvailable && useMultiModel;
  const busy = pendingMode !== null;
  const { data: questions } = useQuery({
    queryKey: [...queryKeys.questions.all, "wrong-count", selectedModule],
    queryFn: () => api.countWrongByModule(selectedModule),
    retry: false,
  });

  return (
    <section aria-label="诊断设置" className="min-w-0 space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-2">
        <div className="w-full sm:w-64">
          <div className="mb-2 flex items-center justify-between text-sm">
            <label htmlFor="diagnosis-module-select" className="font-medium">选择模块</label>
            <Link
              href={{ pathname: "/mistakes", query: { module: selectedModule } }}
              className="inline-flex items-center gap-1 rounded text-[13px] tabular-nums text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring"
            >
              {questions ? `${questions.count.toLocaleString("zh-CN")} 道错题` : "查看错题"}
              <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
          <Select
            id="diagnosis-module-select"
            name="module"
            autoComplete="off"
            value={selectedModule}
            className="h-11 text-base sm:h-10 sm:text-sm"
            disabled={busy}
            onChange={(e) => onModuleChange(e.target.value)}
          >
            {FILTER_MODULES.map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </Select>
        </div>
        <div className="flex min-h-11 items-center gap-3 text-sm sm:min-h-10">
          {multiModelAvailable ? (
            <>
              <label
                htmlFor="multi-model"
                className="flex min-h-11 cursor-pointer items-center gap-2 sm:min-h-10"
              >
                多模型联合诊断
                <span className="text-[13px] tabular-nums text-muted-foreground">
                  {enabledModelCount.toLocaleString("zh-CN")} 个模型
                </span>
              </label>
              <Switch
                id="multi-model"
                checked={multi}
                disabled={busy}
                onCheckedChange={onUseMultiModelChange}
              />
            </>
          ) : (
            <>
              <span>使用主模型</span>
              <Link
                href="/settings"
                className="inline-flex min-h-11 items-center gap-1 rounded text-[13px] text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring sm:min-h-10"
              >
                配置多模型
                <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </>
          )}
        </div>
      </div>

      <div className="border-y">
        <button
          type="button"
          className="flex min-h-11 w-full items-center gap-2 rounded-sm py-2 text-left text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          aria-expanded={editing}
          aria-controls="diagnosis-prompt-editor"
          onClick={() => setEditing(!editing)}
        >
          <Settings2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="shrink-0 text-foreground">自定义诊断要求</span>
          <span className="min-w-0 truncate text-[13px]">{customPrompt.trim() || "可选"}</span>
          <ChevronDown
            className={cn("ml-auto h-4 w-4 shrink-0 transition-transform", editing && "rotate-180")}
            aria-hidden="true"
          />
        </button>
        <div id="diagnosis-prompt-editor" hidden={!editing} className="pb-4">
          <Textarea
            name="custom_prompt"
            aria-label="自定义诊断提示词"
            autoComplete="off"
            rows={3}
            disabled={busy}
            className="text-base sm:text-sm"
            placeholder="例如，分析我容易混淆的概念，给出对比练习…"
            value={customPrompt}
            onChange={(e) => onCustomPromptChange(e.target.value)}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          onClick={onRunModule}
          disabled={busy}
          className="h-11 flex-1 px-2 sm:h-10 sm:flex-none sm:px-4"
        >
          {pendingMode === "module"
            ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
            : <ChartNoAxesCombined className="h-4 w-4" aria-hidden="true" />}
          {pendingMode === "module" ? "综合分析中…" : multi ? "多模型诊断" : "开始综合诊断"}
        </Button>
        <Button
          type="button"
          onClick={onRunBatch}
          disabled={busy}
          variant="outline"
          className="h-11 flex-1 px-2 sm:h-10 sm:flex-none sm:px-4"
        >
          {pendingMode === "batch"
            ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
            : <Layers className="h-4 w-4" aria-hidden="true" />}
          {pendingMode === "batch" ? "逐题分析中…" : "批量逐题诊断"}
        </Button>
        {busy && (
          <Button type="button" variant="ghost" onClick={onCancel} className="h-11 px-2 sm:h-10">
            <X className="h-4 w-4" aria-hidden="true" />
            取消等待
          </Button>
        )}
      </div>
      <p className="text-[13px] leading-relaxed text-muted-foreground empty:hidden" role="status">
        {pendingMode === "module"
          ? multi ? "正在汇总各模型的分析，预计需要 1 至 3 分钟…" : "正在分析错题，预计需要 30 至 120 秒…"
          : pendingMode === "batch"
            ? "正在逐题诊断，完成后可在错题本中查看解析…"
            : questions?.count === 0
              ? "当前模块暂无错题，请选择其他模块或先录入错题。"
              : null}
      </p>
    </section>
  );
}
