"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { ErrorBanner } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { queryKeys } from "@/lib/query/keys";
import { FILTER_MODULES, type BatchDiagnoseResponse } from "@/lib/types";
import { DiagnosisControls } from "./diagnosis-controls";
import { BatchResultCard, DiagnosisHistory, DiagnosisReport } from "./diagnosis-results";
import { createDiagnosisRecord } from "./history-repository";
import { useDiagnosisHistory } from "./use-diagnosis-history";

export function DiagnosisView() {
  return (
    <div className="space-y-7">
      <PageHeader title="模块诊断" description="先看各模块的错题，再安排接下来的复习重点。" />
      <Suspense fallback={<Skeleton className="h-44" />}>
        <DiagnosisWorkspace />
      </Suspense>
    </div>
  );
}

function DiagnosisWorkspace() {
  const queryClient = useQueryClient();
  const params = useSearchParams();
  const selectedModule = FILTER_MODULES.find((m) => m === params.get("module")) ?? FILTER_MODULES[0];
  const [customPrompt, setCustomPrompt] = useState("");
  const [useMultiModel, setUseMultiModel] = useState(false);
  const [pendingMode, setPendingMode] = useState<"module" | "batch" | null>(null);
  const [batchResult, setBatchResult] = useState<(BatchDiagnoseResponse & { module: string }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ all: true } | { all: false; id: string } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const { history, hydrated, selectedId, setSelectedId, addRecord, deleteRecord, clearHistory } = useDiagnosisHistory();
  const matching = history.filter((item) => item.module === selectedModule);
  const record = batchResult ? undefined : matching.find((item) => item.id === selectedId) ?? matching[0];

  const { data: modelConfigs = [], error: settingsError, refetch } = useQuery({
    queryKey: queryKeys.settings.modelConfigs,
    queryFn: ({ signal }) => api.listModelConfigs(signal),
  });
  const enabledModelCount = modelConfigs.filter((c) => c.enabled).length;

  useEffect(() => {
    if (!pendingMode && !customPrompt.trim()) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [pendingMode, customPrompt]);

  function changeModule(module: string, recordId: string | null = null) {
    const url = new URL(window.location.href);
    url.searchParams.set("module", module);
    window.history.replaceState(null, "", url);
    setBatchResult(null);
    setSelectedId(recordId);
    setError(null);
  }

  function cancelPending() {
    abortRef.current?.abort();
    abortRef.current = null;
    setPendingMode(null);
    setError("已取消等待，已开始的模型请求可能仍在运行。");
  }

  function showResult() {
    requestAnimationFrame(() => {
      resultRef.current?.focus({ preventScroll: true });
      resultRef.current?.scrollIntoView({ block: "start" });
    });
  }

  async function runDiagnosis(mode: "module" | "batch") {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setPendingMode(mode);
    setError(null);
    setBatchResult(null);

    const payload = { module: selectedModule, custom_prompt: customPrompt.trim() || undefined };

    try {
      if (mode === "batch") {
        const result = await api.batchDiagnose(payload, controller.signal);
        setBatchResult({ ...result, module: payload.module });
        queryClient.invalidateQueries({ queryKey: queryKeys.questions.all });
        queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
      } else {
        const result =
          useMultiModel && enabledModelCount >= 2
            ? await api.multiModelDiagnose(payload, controller.signal)
            : await api.moduleDiagnose(payload, controller.signal);
        addRecord(createDiagnosisRecord(payload, result));
      }
      showResult();
    } catch (e) {
      if (controller.signal.aborted) return;
      setError((e as Error).message);
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setPendingMode(null);
      }
    }
  }

  return (
    <div className="grid items-start gap-y-6 lg:grid-cols-[minmax(0,1fr)_268px] lg:gap-x-8 xl:gap-x-12">
      <div className="min-w-0 space-y-4">
        <DiagnosisControls
          selectedModule={selectedModule}
          customPrompt={customPrompt}
          useMultiModel={useMultiModel}
          enabledModelCount={enabledModelCount}
          pendingMode={pendingMode}
          onModuleChange={changeModule}
          onCustomPromptChange={setCustomPrompt}
          onUseMultiModelChange={setUseMultiModel}
          onRunModule={() => runDiagnosis("module")}
          onRunBatch={() => runDiagnosis("batch")}
          onCancel={cancelPending}
        />
        {settingsError && (
          <ErrorBanner message="未能读取多模型配置，仍可使用主模型。" onRetry={() => refetch()} />
        )}
        {error && <ErrorBanner message={error} />}
      </div>

      {hydrated ? (
        <DiagnosisHistory
          pending={pendingMode !== null}
          history={history}
          selectedId={record?.id ?? null}
          onSelect={(id) => {
            const selected = history.find(item => item.id === id);
            if (!selected) return;
            changeModule(selected.module, selected.id);
            showResult();
          }}
          onDelete={(id) => setConfirm({ all: false, id })}
          onRequestClear={() => setConfirm({ all: true })}
        />
      ) : (
        <Skeleton className="h-16" />
      )}

      {(record || batchResult) && (
        <div
          ref={resultRef}
          tabIndex={-1}
          role="region"
          aria-label="诊断结果"
          className="min-w-0 scroll-mt-20 space-y-5 focus-visible:ring-2 focus-visible:ring-ring lg:col-start-1 lg:scroll-mt-6"
        >
          {batchResult && <BatchResultCard data={batchResult} module={batchResult.module} />}
          {record && <DiagnosisReport key={record.id} record={record} />}
        </div>
      )}
      <ConfirmDialog
        open={!!confirm}
        title={confirm?.all ? "清空诊断历史" : "删除诊断记录"}
        description={confirm?.all
          ? "清空当前浏览器中的全部诊断报告？此操作不可恢复。"
          : "从当前浏览器删除这份诊断报告？此操作不可恢复。"}
        confirmLabel={confirm?.all ? "确认清空" : "确认删除"}
        onConfirm={() => {
          if (!confirm) return;
          if (confirm.all) clearHistory();
          else deleteRecord(confirm.id);
          setConfirm(null);
        }}
        onCancel={() => setConfirm(null)}
      />
    </div>
  );
}
