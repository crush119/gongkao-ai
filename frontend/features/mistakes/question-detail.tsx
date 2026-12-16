"use client";

import { useEffect, useState } from "react";
import { Check, ChevronRight, Copy, LoaderCircle, Sparkles, Trash2, X } from "lucide-react";

import { DiagnosisCard } from "@/components/shared/diagnosis-card";
import { ErrorBanner } from "@/components/shared/empty-state";
import { RichText } from "@/components/shared/rich-text";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { Question } from "@/lib/types";
import { cn } from "@/lib/utils";
import { hasValidDiagnosis, parseOptions } from "./question-utils";

function OptionList({ question }: { question: Question }) {
  const options = parseOptions(question.options);
  if (!options) return null;
  const correct = question.correct_answer?.normalize("NFKC").toUpperCase();
  const chosen = question.user_answer?.normalize("NFKC").toUpperCase();
  return (
    <ul aria-label="选项" className="space-y-1.5">
      {Object.entries(options).map(([key, value]) => {
        const letter = key.toUpperCase();
        const right = correct?.includes(letter);
        const wrong = chosen?.includes(letter) && correct && !right;
        return (
          <li
            key={key}
            className={cn(
              "flex items-start gap-3 rounded-sm px-3 py-2.5 leading-7",
              right ? "bg-success-soft" : wrong && "bg-destructive-soft"
            )}
          >
            <span className={cn(
              "min-w-5 max-w-[25%] font-semibold",
              right ? "text-success" : wrong ? "text-destructive" : "text-muted-foreground"
            )}>
              {key}
            </span>
            <RichText className="min-w-0 flex-1" html={value} />
            {right && <Check className="mt-1 h-5 w-5 shrink-0 text-success" aria-label="正确选项" />}
            {wrong && <X className="mt-1 h-5 w-5 shrink-0 text-destructive" aria-label="误选" />}
          </li>
        );
      })}
    </ul>
  );
}

export interface QuestionDetailProps {
  question: Question;
  customPrompt: string;
  diagnosing: boolean;
  diagnosisError?: string;
  busy: boolean;
  onCustomPromptChange: (value: string) => void;
  onDiagnose: (id: number) => void;
  onRequestDelete: (id: number) => void;
}

export function QuestionDetail({
  question,
  customPrompt,
  diagnosing,
  diagnosisError,
  busy,
  onCustomPromptChange,
  onDiagnose,
  onRequestDelete,
}: QuestionDetailProps) {
  const [copied, setCopied] = useState<"done" | "failed" | null>(null);
  const diagnosed = hasValidDiagnosis(question);

  useEffect(() => {
    if (!copied) return;
    const timeout = window.setTimeout(() => setCopied(null), 3000);
    return () => window.clearTimeout(timeout);
  }, [copied]);

  async function copyContent() {
    try {
      await navigator.clipboard.writeText(question.content);
      setCopied("done");
    } catch {
      setCopied("failed");
    }
  }

  return (
    <article className="mx-auto max-w-[44em] space-y-6 pb-8 [overflow-wrap:anywhere]">
      <header className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-1 pt-1.5">
          <h2 className="flex flex-wrap items-baseline gap-x-2 text-[19px] font-bold">
            {question.module || "未分类"}
            <span className="text-[13px] font-normal tabular-nums text-muted-foreground">
              #{question.id}
            </span>
          </h2>
          {question.knowledge_tag && (
            <p className="text-[13px] leading-6 text-muted-foreground">{question.knowledge_tag}</p>
          )}
        </div>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={copyContent}
          className="shrink-0 text-muted-foreground"
        >
          {copied === "done"
            ? <Check className="h-4 w-4 text-success" aria-hidden="true" />
            : <Copy className="h-4 w-4" aria-hidden="true" />}
          <span aria-live="polite">{copied === "done" ? "已复制" : "复制题干"}</span>
        </Button>
      </header>
      {copied === "failed" && (
        <p role="status" className="text-sm text-destructive">无法访问剪贴板，请选中题干手动复制。</p>
      )}

      <div className="max-w-[42em] whitespace-pre-wrap font-serif text-[17px] leading-[1.95] sm:text-[18px]">
        <RichText html={question.content} />
      </div>
      <OptionList question={question} />
      {(question.user_answer || question.correct_answer || question.time_spent != null) && (
        <dl className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-muted-foreground">
          {question.user_answer && (
            <div className="flex min-w-0 items-baseline gap-2">
              <dt className="shrink-0">你的答案</dt>
              <dd className={cn("font-semibold", question.is_correct ? "text-success" : "text-destructive")}>
                {question.user_answer}
              </dd>
            </div>
          )}
          {question.correct_answer && (
            <div className="flex min-w-0 items-baseline gap-2">
              <dt className="shrink-0">正确答案</dt>
              <dd className="font-semibold text-success">{question.correct_answer}</dd>
            </div>
          )}
          {question.time_spent != null && (
            <div className="flex items-baseline gap-2">
              <dt>用时</dt>
              <dd className="tabular-nums text-foreground">{question.time_spent}&nbsp;秒</dd>
            </div>
          )}
        </dl>
      )}

      {question.explanation && (
        <section className="max-w-[42em] space-y-2 border-t pt-5">
          <h3 className="font-semibold">官方解析</h3>
          <div className="whitespace-pre-wrap font-serif text-[16px] leading-8">
            <RichText html={question.explanation} />
          </div>
        </section>
      )}

      <section aria-label="单题操作" className="space-y-3 border-t-[3px] border-double pt-4">
        <details className="group">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground [&::-webkit-details-marker]:hidden">
            <ChevronRight className="h-4 w-4 transition-transform group-open:rotate-90" aria-hidden="true" />
            自定义诊断要求{customPrompt.trim() && "（已填写）"}
          </summary>
          <Textarea
            aria-label="自定义诊断要求"
            name="custom_prompt"
            autoComplete="off"
            rows={3}
            placeholder="例如，请先找出主体，再逐一排除错误选项…"
            value={customPrompt}
            onChange={(e) => onCustomPromptChange(e.target.value)}
          />
        </details>
        {diagnosisError && <ErrorBanner message={diagnosisError} />}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button type="button" onClick={() => onDiagnose(question.id)} disabled={busy}>
            {diagnosing
              ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
              : <Sparkles className="h-4 w-4" aria-hidden="true" />}
            <span aria-live="polite">{diagnosing ? "诊断中…" : diagnosed ? "重新诊断" : "AI 诊断"}</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={busy}
            onClick={() => onRequestDelete(question.id)}
            className="text-muted-foreground hover:bg-destructive-soft hover:text-destructive"
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            删除题目
          </Button>
        </div>
      </section>
      {diagnosed && question.diagnosis && <DiagnosisCard d={question.diagnosis} />}
    </article>
  );
}
