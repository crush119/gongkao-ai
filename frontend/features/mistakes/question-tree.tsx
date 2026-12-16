"use client";

import { useState } from "react";
import Link from "next/link";
import { CheckCircle2, ChevronRight, Trash2 } from "lucide-react";

import { Skeleton } from "@/components/ui/skeleton";
import { parseRichText } from "@/lib/security/rich-text-parser";
import type { Question } from "@/lib/types";
import { cn } from "@/lib/utils";
import { hasValidDiagnosis, type QuestionModuleGroup } from "./question-utils";

export interface QuestionTreeProps {
  groups: QuestionModuleGroup[];
  selectedId: number | null;
  onlyWrong: boolean;
  loading: boolean;
  busy: boolean;
  hasAnyServerItems: boolean;
  onSelect: (question: Question) => void;
  onRequestClearModule: (module: string) => void;
}

function Disclosure({ open, onToggle, children }: {
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={onToggle}
      className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-md px-1 text-left transition-colors hover:text-primary focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring min-[960px]:min-h-9"
    >
      <ChevronRight
        className={cn("h-4 w-4 shrink-0 transition-transform duration-150", open && "rotate-90")}
        aria-hidden="true"
      />
      {children}
    </button>
  );
}

export function QuestionTree({
  groups,
  selectedId,
  onlyWrong,
  loading,
  busy,
  hasAnyServerItems,
  onSelect,
  onRequestClearModule,
}: QuestionTreeProps) {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());

  function toggle(key: string) {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  if (loading) {
    return (
      <div className="space-y-3 py-4" role="status">
        <span className="sr-only">正在加载题目…</span>
        <Skeleton className="h-5 w-28" />
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-5/6" />
      </div>
    );
  }

  if (groups.length === 0) {
    return (
      <div role="status" className="py-14 text-center text-sm leading-7 text-muted-foreground">
        {hasAnyServerItems ? (
          <p>本页没有匹配的题目，请调整关键词或诊断状态。</p>
        ) : (
          <p>
            {onlyWrong ? "暂无错题" : "暂无题目"}，可用插件同步或
            <Link href="/upload" className="text-primary underline-offset-4 hover:underline">手动录入</Link>。
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="divide-y [overflow-wrap:anywhere]">
      {groups.map(({ module, count, subtypes }) => {
        const moduleKey = JSON.stringify([module]);
        const moduleOpen = !collapsed.has(moduleKey);
        return (
          <section key={module} className="py-2 first:pt-0">
            <div className="flex items-center gap-1">
              <h2 className="flex min-w-0 flex-1 text-[15px] font-semibold">
                <Disclosure open={moduleOpen} onToggle={() => toggle(moduleKey)}>
                  <span className="min-w-0">{module}</span>
                  <span className="shrink-0 text-[13px] font-normal tabular-nums text-muted-foreground">
                    {count} 题
                  </span>
                </Disclosure>
              </h2>
              <button
                type="button"
                className="grid h-11 w-11 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-destructive-soft hover:text-destructive focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 min-[960px]:h-9 min-[960px]:w-9"
                aria-label={`清空${module}错题`}
                title={`清空${module}错题`}
                disabled={busy}
                onClick={() => onRequestClearModule(module)}
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            {moduleOpen && subtypes.map(({ name, questions }) => {
              const key = JSON.stringify([module, name]);
              const open = !collapsed.has(key);
              return (
                <div key={key} className="mb-1">
                  <h3 className="flex pl-3 text-[13px] text-muted-foreground">
                    <Disclosure open={open} onToggle={() => toggle(key)}>
                      <span className="min-w-0">{name}</span>
                      <span className="tabular-nums">{questions.length}</span>
                    </Disclosure>
                  </h3>
                  {open && questions.map((q) => {
                    const preview = parseRichText(q.content)
                      .map((s) => s.type === "image" ? "［配图］" : s.value)
                      .join("").trim();
                    const selected = selectedId === q.id;
                    return (
                      <button
                        key={q.id}
                        type="button"
                        id={`mistake-${q.id}`}
                        aria-current={selected ? "true" : undefined}
                        className={cn(
                          "flex min-h-11 w-full items-center gap-2 rounded-sm border-b border-transparent py-2.5 pl-7 pr-3 text-left text-sm leading-6 transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                          selected ? "hover:bg-muted min-[960px]:bg-primary/10 min-[960px]:font-medium min-[960px]:text-primary" : "hover:bg-muted"
                        )}
                        onClick={() => onSelect(q)}
                      >
                        <span className="line-clamp-2 min-w-0 flex-1">
                          {!onlyWrong && (
                            <span className={q.is_correct ? "mr-2 text-success" : "mr-2 text-destructive"}>
                              {q.is_correct ? "答对" : "答错"}
                            </span>
                          )}
                          {preview || `题目 #${q.id}`}
                        </span>
                        {hasValidDiagnosis(q) && (
                          <CheckCircle2 aria-label="已诊断" className="h-4 w-4 shrink-0 text-success" />
                        )}
                        <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground min-[960px]:hidden" />
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </section>
        );
      })}
    </div>
  );
}
