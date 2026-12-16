"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ClipboardList, FileText, Loader2, ScanText } from "lucide-react";

import { DiagnosisCard } from "@/components/shared/diagnosis-card";
import { ErrorBanner } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { queryKeys } from "@/lib/query/keys";
import type { DiagnoseResponse } from "@/lib/types";
import { cn } from "@/lib/utils";
import { StructuredUploadForm, readStructuredQuestion } from "./structured-upload-form";
import { TextUploadForm } from "./text-upload-form";

const modes = [
  { id: "text", title: "纯文本粘贴", icon: FileText },
  { id: "structured", title: "结构化录入", icon: ClipboardList },
] as const;

const prompts = {
  "审题陷阱": "请找出题干中容易遗漏的条件，指出可能导致误选的审题陷阱。",
  "快速解法": "请给出适合考场的快速解法，并说明适用条件。",
  "选项辨析": "请逐项分析各选项，重点比较容易混淆的选项。",
} as const;

type UploadMode = (typeof modes)[number]["id"];

function UploadPanel({ mode, active, loading, setLoading }: {
  mode: UploadMode;
  active: boolean;
  loading: boolean;
  setLoading: (busy: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<DiagnoseResponse | null>(null);
  const [savedId, setSavedId] = useState<number | null>(null);
  const [save, setSave] = useState(true);
  const [prompt, setPrompt] = useState("");
  const [dirty, setDirty] = useState(false);
  const report = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!dirty) return;
    function guard(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [dirty]);

  useEffect(() => {
    if (result && report.current) {
      report.current.focus({ preventScroll: true });
      report.current.scrollIntoView?.({ block: "start" });
    }
  }, [result]);

  function onEdit() {
    setSavedId(null);
    setDirty(true);
    setResult(null);
    setError(null);
  }

  function refreshQuestions() {
    queryClient.invalidateQueries({ queryKey: queryKeys.questions.all });
    queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;
    const form = new FormData(event.currentTarget);
    const structured = mode === "structured";
    const question = structured ? readStructuredQuestion(form) : { content: String(form.get("content")) };
    const custom_prompt = String(form.get("custom_prompt") || "").trim() || undefined;
    setLoading(true);
    setError(null);
    try {
      let id = save ? savedId : null;
      if (save && id === null) {
        const created = structured
          ? await api.createQuestion({ ...question, source: "manual" }, false)
          : await api.createFromText(question.content, false);
        id = created.id;
        setSavedId(id);
        setDirty(false);
        refreshQuestions();
      }
      const diagnosis = await api.diagnose(
        id === null ? { ...question, custom_prompt } : { question_id: id, custom_prompt }
      );
      setResult(diagnosis);
      setDirty(false);
      if (id !== null) refreshQuestions();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  const pending = loading && active;
  return (
    <div id={`panel-${mode}`} role="tabpanel" aria-labelledby={`tab-${mode}`} hidden={!active}>
      <form className="grid gap-3 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] lg:gap-10" onSubmit={submit}>
        <fieldset disabled={pending} className="min-w-0">
          {mode === "text" ? <TextUploadForm onEdit={onEdit} /> : <StructuredUploadForm onEdit={onEdit} />}
        </fieldset>
        <div className="min-w-0 lg:border-l lg:pl-9">
          <fieldset disabled={pending} className="min-w-0">
            <legend className="flex min-h-9 items-center gap-2 text-sm font-medium">
              诊断重点
              <span className="text-[13px] font-normal text-muted-foreground">选填</span>
            </legend>
            <div className="mb-3 mt-1 flex flex-wrap gap-2 lg:mb-4 lg:mt-2">
              {Object.entries(prompts).map(([name, value]) => (
                <Button
                  key={name}
                  type="button"
                  variant="outline"
                  size="sm"
                  className={cn(
                    "min-h-11 px-2.5 text-[13px] sm:min-h-9",
                    prompt === value && "border-primary bg-primary/5 text-primary"
                  )}
                  aria-pressed={prompt === value}
                  onClick={() => setPrompt(prompt === value ? "" : value)}
                >
                  {name}
                </Button>
              ))}
            </div>
            <Textarea
              aria-label="自定义诊断提示词"
              name="custom_prompt"
              autoComplete="off"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              className="min-h-20 text-base leading-6 lg:min-h-40 lg:text-sm lg:leading-7"
              rows={3}
              placeholder="补充诊断要求，例如分析误选原因…"
            />
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-3 lg:mt-4 lg:pt-4">
              <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  name="save"
                  checked={save}
                  onChange={(e) => {
                    setSave(e.target.checked);
                    setResult(null);
                    setError(null);
                  }}
                  className="h-4 w-4"
                />
                存入错题本
              </label>
              <Button type="submit" disabled={pending} className="min-h-11 sm:min-h-10">
                {pending ? <Loader2 aria-hidden="true" size={16} className="animate-spin" /> : <ScanText aria-hidden="true" size={16} />}
                {pending ? "诊断中…" : savedId !== null && save && error ? "重试诊断" : result ? "重新诊断" : "开始诊断"}
              </Button>
            </div>
          </fieldset>
          <div className="mt-3 space-y-3 text-sm [overflow-wrap:anywhere]" role="status" aria-live="polite">
            {savedId !== null && (
              <p className="flex items-start gap-2 text-success">
                <CheckCircle2 aria-hidden="true" size={16} className="mt-0.5 shrink-0" />
                已存入错题本（#{savedId}）{error && save ? "，重试不会重复录入。" : ""}
              </p>
            )}
            {error && <ErrorBanner message={error} />}
          </div>
        </div>
      </form>
      <div ref={report} tabIndex={-1} aria-live="polite" className="mt-8 min-w-0 max-w-3xl scroll-mt-20 rounded-md [overflow-wrap:anywhere] empty:hidden">
        {pending ? (
            <div className="space-y-4" role="status">
              <h2 className="text-base font-semibold">正在分析题目…</h2>
              <Skeleton className="h-5 w-4/5" />
              <Skeleton className="h-20 w-full" />
              <Skeleton className="h-5 w-3/4" />
            </div>
          ) : result ? (
            <>
              {error && <p className="mb-3 text-sm text-muted-foreground">本次诊断失败，以下为上次的结果。</p>}
              <DiagnosisCard d={result} />
            </>
        ) : null}
      </div>
    </div>
  );
}

export function UploadView() {
  const [mode, setMode] = useState<UploadMode>("text");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setMode(new URLSearchParams(location.search).get("mode") === "structured" ? "structured" : "text");
  }, []);

  function switchMode(next: UploadMode) {
    if (loading || next === mode) return;
    setMode(next);
    const url = new URL(location.href);
    if (next === "text") url.searchParams.delete("mode");
    else url.searchParams.set("mode", next);
    window.history.replaceState(null, "", url);
    document.getElementById(`tab-${next}`)?.focus();
  }

  return (
    <div className="space-y-4 lg:space-y-6">
      <PageHeader title="录入诊断" />
      <div role="tablist" aria-label="录入方式" className="flex gap-5 border-b">
        {modes.map(({ id, title, icon: Icon }) => (
          <button
            key={id}
            type="button"
            id={`tab-${id}`}
            role="tab"
            aria-controls={`panel-${id}`}
            aria-selected={mode === id}
            tabIndex={mode === id ? 0 : -1}
            disabled={loading}
            onClick={() => switchMode(id)}
            onKeyDown={(event) => {
              if (["ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) {
                event.preventDefault();
                switchMode(event.key === "Home" ? "text" : event.key === "End" ? "structured" : id === "text" ? "structured" : "text");
              }
            }}
            className={cn(
              "-mb-px inline-flex min-h-11 items-center gap-2 border-b-2 text-sm font-medium transition-colors hover:text-primary",
              mode === id ? "border-primary text-primary" : "border-transparent text-muted-foreground"
            )}
          >
            <Icon size={16} aria-hidden="true" />{title}
          </button>
        ))}
      </div>
      {modes.map(({ id }) => (
        <UploadPanel key={id} mode={id} active={mode === id} loading={loading} setLoading={setLoading} />
      ))}
    </div>
  );
}
