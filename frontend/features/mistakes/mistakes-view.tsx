"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ChevronLeft, ChevronRight } from "lucide-react";
import { useSearchParams } from "next/navigation";

import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { ErrorBanner } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { api } from "@/lib/api";
import { FILTER_MODULES } from "@/lib/types";
import { FilterBar } from "./filter-bar";
import {
  useClearModuleMutation,
  useDeleteQuestionMutation,
  useDiagnoseQuestionMutation,
  useMistakesQuery,
} from "./hooks";
import { QuestionDetail } from "./question-detail";
import { QuestionTree } from "./question-tree";
import {
  filterQuestionsLocal,
  groupQuestions,
  type DiagnosisStatusFilter,
} from "./question-utils";

type PendingConfirm =
  | { kind: "delete-question"; id: number }
  | { kind: "clear-module"; module: string; count: number };

function updateAddress(values: Record<string, string>, push = false) {
  const url = new URL(window.location.href);
  for (const [key, value] of Object.entries(values)) {
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  if (push) window.history.pushState({ fromQuestionList: true }, "", url);
  else window.history.replaceState(
    { fromQuestionList: !!values.question && window.history.state?.fromQuestionList },
    "",
    url
  );
}

export function MistakesView() {
  const params = useSearchParams();
  const moduleParam = params.get("module") || "";
  const moduleFilter = (FILTER_MODULES as readonly string[]).includes(moduleParam) ? moduleParam : "";
  const onlyWrong = params.get("only_wrong") !== "false";
  const page = Math.max(1, Number.parseInt(params.get("page") || "", 10) || 1);
  const status = params.get("diagnosis");
  const diagnosisStatus: DiagnosisStatusFilter =
    status === "diagnosed" || status === "undiagnosed" ? status : "all";
  const [keyword, setKeyword] = useState(params.get("q") || "");
  const selectedId = Number(params.get("question")) || null;
  const origin = useRef<{ scroll: number; id: number } | null>(null);
  const back = useRef<HTMLButtonElement>(null);
  const reader = useRef<HTMLDivElement>(null);
  const [customPrompt, setCustomPrompt] = useState("");
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmState, setConfirmState] = useState<PendingConfirm | null>(null);
  const [checkingModuleCount, setCheckingModuleCount] = useState(false);

  const query = useMistakesQuery({ module: moduleFilter, onlyWrong, page });
  const diagnoseMutation = useDiagnoseQuestionMutation();
  const deleteMutation = useDeleteQuestionMutation();
  const clearModuleMutation = useClearModuleMutation();

  // 当翻页后遇到空页（例如删空了第 2 页）自动回退到第 1 页
  useEffect(() => {
    if (!query.isLoading && !query.error && query.items.length === 0 && page > 1) {
      updateAddress({ page: "", question: "" });
    }
  }, [query.isLoading, query.error, query.items.length, page]);

  const filteredItems = useMemo(
    () =>
      filterQuestionsLocal(query.items, {
        keyword,
        diagnosisStatus,
      }),
    [query.items, keyword, diagnosisStatus]
  );

  const groups = useMemo(() => groupQuestions(filteredItems), [filteredItems]);
  const ordered = useMemo(
    () => groups.flatMap((g) => g.subtypes.flatMap((sub) => sub.questions)),
    [groups]
  );
  const index = ordered.findIndex((q) => q.id === selectedId);
  // 报告写入后题目可能已不符合「未诊断」筛选，阅读区保留原题，目录继续按条件更新。
  const reviewed = selectedId === diagnoseMutation.variables?.question_id
    ? query.items.find((q) => q.id === selectedId)
    : undefined;
  const inDetail = index >= 0 || !!reviewed;
  const selected = reviewed ?? ordered[Math.max(0, index)];

  useEffect(() => {
    if (inDetail) {
      if (window.matchMedia("(max-width: 959px)").matches) {
        back.current?.focus({ preventScroll: true });
        window.scrollTo({ top: 0, behavior: "instant" });
      } else if (reader.current && reader.current.getBoundingClientRect().top < 0) {
        reader.current.scrollIntoView({ block: "start" });
      }
    } else if (origin.current) {
      const { scroll, id } = origin.current;
      origin.current = null;
      document.getElementById(`mistake-${id}`)?.focus({ preventScroll: true });
      window.scrollTo({ top: scroll, behavior: "instant" });
    }
  }, [inDetail, selectedId]);

  function openQuestion(id: number) {
    setNotice(null);
    if (!diagnoseMutation.isPending) diagnoseMutation.reset();
    setActionError(null);
    const push = !inDetail && window.matchMedia("(max-width: 959px)").matches;
    if (push) origin.current = { scroll: window.scrollY, id };
    updateAddress({ question: String(id) }, push);
  }

  function returnToList() {
    if (window.history.state?.fromQuestionList) window.history.back();
    else updateAddress({ question: "" });
  }

  const busy =
    diagnoseMutation.isPending ||
    deleteMutation.isPending ||
    clearModuleMutation.isPending ||
    checkingModuleCount;

  function changeFilter(changes: Record<string, string>) {
    if (!diagnoseMutation.isPending) diagnoseMutation.reset();
    setActionError(null);
    setNotice(null);
    updateAddress({ ...changes, question: "" });
  }

  async function handleDiagnose(id: number) {
    setActionError(null);
    setNotice(null);
    if (!selectedId) updateAddress({ question: String(id) });
    try {
      await diagnoseMutation.mutateAsync({
        question_id: id,
        custom_prompt: customPrompt.trim() || undefined,
      });
      setNotice("AI 诊断已完成并更新。");
    } catch {
      // 错误与发起诊断的题目一起显示。
    }
  }

  async function handleRequestClearModule(mod: string) {
    setActionError(null);
    setNotice(null);
    setCheckingModuleCount(true);
    try {
      const { count } = await api.countWrongByModule(mod);
      if (count === 0) {
        setNotice(`「${mod}」模块没有要清空的错题。`);
        query.refetch();
        return;
      }
      setConfirmState({ kind: "clear-module", module: mod, count });
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setCheckingModuleCount(false);
    }
  }

  async function handleConfirmAction() {
    if (!confirmState) return;
    setActionError(null);
    setNotice(null);
    try {
      if (confirmState.kind === "delete-question") {
        await deleteMutation.mutateAsync(confirmState.id);
        if (selectedId === confirmState.id) returnToList();
        setNotice("题目已删除。");
      } else {
        const { deleted } = await clearModuleMutation.mutateAsync({
          module: confirmState.module,
          expectedCount: confirmState.count,
        });
        updateAddress({ question: "" });
        setNotice(`已清空「${confirmState.module}」模块的 ${deleted} 道错题。`);
      }
    } catch (e) {
      setActionError((e as Error).message);
      query.refetch();
    } finally {
      setConfirmState(null);
    }
  }

  return (
    <div>
      <div className={cn("space-y-5", inDetail && "hidden min-[960px]:block")}>
        <PageHeader
          title="错题本"
          actions={
            <span role="status" className="text-[13px] tabular-nums text-muted-foreground">
              {!query.error && (query.isLoading ? "加载中…" : `本页 ${ordered.length} 题`)}
            </span>
          }
        />
        <FilterBar
          moduleFilter={moduleFilter}
          onlyWrong={onlyWrong}
          diagnosisStatus={diagnosisStatus}
          keyword={keyword}
          page={page}
          hasNext={query.hasNext}
          loading={query.isLoading}
          disabled={busy}
          onModuleChange={(module) => changeFilter({ module, page: "" })}
          onOnlyWrongChange={(flag) => changeFilter({ only_wrong: flag ? "" : "false", page: "" })}
          onDiagnosisStatusChange={(value) => changeFilter({ diagnosis: value === "all" ? "" : value })}
          onKeywordChange={(q) => {
            setKeyword(q);
            changeFilter({ q });
          }}
          onPageChange={(page) => changeFilter({ page: String(page) })}
        />
      </div>

      {actionError && <ErrorBanner message={actionError} />}
      {query.error && <ErrorBanner message={query.error.message} onRetry={() => query.refetch()} />}
      {notice && (
        <p role="status" aria-live="polite" className="py-3 text-sm text-success">
          {notice}
        </p>
      )}

      {!query.error && (
        <div className={cn(
          "mt-3 min-[960px]:mt-5",
          selected && "min-[960px]:grid min-[960px]:grid-cols-[minmax(15rem,31%)_minmax(0,1fr)] min-[960px]:items-start min-[960px]:gap-6 xl:gap-9"
        )}>
          <div className={cn(
            "min-w-0",
            inDetail && "hidden min-[960px]:block",
            selected && "min-[960px]:sticky min-[960px]:top-6 min-[960px]:max-h-[calc(100dvh-3rem)] min-[960px]:overflow-y-auto min-[960px]:border-r min-[960px]:pr-4"
          )}>
            <QuestionTree
              groups={groups}
              selectedId={selected?.id ?? null}
              onlyWrong={onlyWrong}
              loading={query.isLoading}
              busy={busy}
              hasAnyServerItems={query.items.length > 0}
              onSelect={(q) => openQuestion(q.id)}
              onRequestClearModule={handleRequestClearModule}
            />
          </div>
          {selected && (
            <div ref={reader} className={cn("min-w-0 scroll-mt-6", !inDetail && "hidden min-[960px]:block")}>
              <div className="mb-3 flex items-center justify-between border-b pb-2 min-[960px]:hidden">
                <h1 className="sr-only">错题详情</h1>
                <Button ref={back} variant="ghost" onClick={returnToList} className="px-1.5">
                  <ArrowLeft aria-hidden="true" className="h-4 w-4" /> 返回目录
                </Button>
                <div className="flex items-center gap-1">
                  <Button
                    size="icon" variant="ghost" aria-label="上一题"
                    disabled={index <= 0 || busy}
                    onClick={() => openQuestion(ordered[index - 1].id)}
                  >
                    <ChevronLeft aria-hidden="true" className="h-4 w-4" />
                  </Button>
                  <span className="text-[13px] tabular-nums text-muted-foreground">
                    {index < 0 ? "已诊断" : `${index + 1} / ${ordered.length}`}
                  </span>
                  <Button
                    size="icon" variant="ghost" aria-label="下一题"
                    disabled={index >= ordered.length - 1 || busy}
                    onClick={() => openQuestion(ordered[index + 1].id)}
                  >
                    <ChevronRight aria-hidden="true" className="h-4 w-4" />
                  </Button>
                </div>
              </div>
              <QuestionDetail
                key={selected.id}
                question={selected}
                customPrompt={customPrompt}
                diagnosing={diagnoseMutation.isPending && diagnoseMutation.variables?.question_id === selected.id}
                diagnosisError={
                  diagnoseMutation.variables?.question_id === selected.id
                    ? diagnoseMutation.error?.message
                    : undefined
                }
                busy={busy}
                onCustomPromptChange={setCustomPrompt}
                onDiagnose={handleDiagnose}
                onRequestDelete={(id) => setConfirmState({ kind: "delete-question", id })}
              />
            </div>
          )}
        </div>
      )}

      <ConfirmDialog
        open={confirmState !== null}
        title={
          confirmState?.kind === "clear-module"
            ? `清空「${confirmState.module}」错题`
            : "删除题目"
        }
        description={
          confirmState?.kind === "clear-module"
            ? `确认清空「${confirmState.module}」模块所有页面的 ${confirmState.count} 道错题及其诊断？答对的题目与练习统计将保留。此操作不可恢复。`
            : "确认删除这道题及其诊断报告？此操作不可恢复。"
        }
        confirmLabel={
          confirmState?.kind === "clear-module" ? "确认清空" : "确认删除"
        }
        pending={deleteMutation.isPending || clearModuleMutation.isPending}
        onConfirm={handleConfirmAction}
        onCancel={() => setConfirmState(null)}
      />
    </div>
  );
}
