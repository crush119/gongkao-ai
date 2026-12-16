"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Pencil, PlugZap, Plus, Trash2 } from "lucide-react";

import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { ErrorBanner } from "@/components/shared/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api";
import { queryKeys } from "@/lib/query/keys";
import type {
  ModelConfig,
  ModelConfigCreateRequest,
  ModelConfigUpdateRequest,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import {
  ModelConfigForm,
  type ModelConfigFormValues,
} from "./model-config-form";

interface RowTestStatus {
  testing: boolean;
  ok?: boolean;
  message?: string;
}

function ModelConfigRow({
  config,
  testStatus,
  toggling,
  editing,
  onToggleEnabled,
  onEdit,
  onDelete,
  onTest,
}: {
  config: ModelConfig;
  testStatus?: RowTestStatus;
  toggling: boolean;
  editing: boolean;
  onToggleEnabled: (enabled: boolean) => void;
  onEdit: () => void;
  onDelete: () => void;
  onTest: () => void;
}) {
  return (
    <div className="py-4 [overflow-wrap:anywhere]">
      <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center sm:gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold">{config.name}</h3>
            {config.is_judge && <Badge variant="warning">裁判模型</Badge>}
          </div>
          <p translate="no" className="mt-1 text-sm">{config.model_name}</p>
          <div className="mt-1 flex flex-wrap gap-x-3 text-[13px] text-muted-foreground">
            <span translate="no">{config.base_url}</span>
            <span translate="no">{config.key_masked || "未配置密钥"}</span>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <label className="mr-auto flex min-h-11 cursor-pointer items-center gap-2 pr-2 sm:pr-4">
            <Switch
              aria-label={`启用或禁用 ${config.name}`}
              checked={config.enabled}
              disabled={toggling || editing}
              onCheckedChange={onToggleEnabled}
            />
            <span className="text-[13px] text-muted-foreground">
              {config.enabled ? "启用" : "禁用"}
            </span>
          </label>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="min-h-11 px-2 text-sm sm:min-h-9"
            aria-label={`测试 ${config.name}`}
            disabled={testStatus?.testing || editing}
            onClick={onTest}
          >
            {testStatus?.testing ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <PlugZap size={16} aria-hidden="true" />}
            {testStatus?.testing ? "测试中…" : "测试"}
          </Button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label={`编辑 ${config.name}`}
            title="编辑模型"
            disabled={editing || testStatus?.testing}
            onClick={onEdit}
          >
            <Pencil size={16} aria-hidden="true" />
          </Button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label={`删除 ${config.name}`}
            title="删除模型"
            className="text-muted-foreground hover:bg-destructive-soft hover:text-destructive"
            disabled={editing || testStatus?.testing}
            onClick={onDelete}
          >
            <Trash2 size={16} aria-hidden="true" />
          </Button>
        </div>
      </div>
      <p
        role="status"
        aria-live="polite"
        className={cn("mt-2 text-sm empty:hidden", testStatus?.ok ? "text-success" : "text-destructive")}
      >
        {testStatus?.message}
      </p>
    </div>
  );
}

export function MultiModelSection() {
  const queryClient = useQueryClient();
  const [formState, setFormState] = useState<
    { open: false } | { open: true; editing: ModelConfig | null }
  >({ open: false });
  const [deletingTarget, setDeletingTarget] = useState<ModelConfig | null>(null);
  const [rowTests, setRowTests] = useState<Record<number, RowTestStatus>>({});
  const [toggling, setToggling] = useState<Record<number, boolean>>({});
  const [feedback, setFeedback] = useState<{
    kind: "ok" | "err";
    text: string;
  } | null>(null);

  const configsQuery = useQuery({
    queryKey: queryKeys.settings.modelConfigs,
    queryFn: ({ signal }) => api.listModelConfigs(signal),
  });

  const createMutation = useMutation({
    mutationFn: (payload: ModelConfigCreateRequest) =>
      api.createModelConfig(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.settings.modelConfigs,
      });
      setFormState({ open: false });
      setFeedback({ kind: "ok", text: "已添加模型配置。" });
    },
    onError: (e: Error) => {
      setFeedback({ kind: "err", text: e.message });
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: number;
      payload: ModelConfigUpdateRequest;
    }) => api.updateModelConfig(id, payload),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.settings.modelConfigs,
      });
      setFormState({ open: false });
      setFeedback({ kind: "ok", text: "已更新模型配置。" });
    },
    onError: (e: Error) => {
      setFeedback({ kind: "err", text: e.message });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => api.deleteModelConfig(id),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.settings.modelConfigs,
      });
      setDeletingTarget(null);
      setFeedback({ kind: "ok", text: "已删除模型配置。" });
    },
    onError: (e: Error) => {
      setDeletingTarget(null);
      setFeedback({ kind: "err", text: e.message });
    },
  });

  async function handleToggleEnabled(config: ModelConfig, enabled: boolean) {
    setFeedback(null);
    setToggling((old) => ({ ...old, [config.id]: true }));
    try {
      await api.updateModelConfig(config.id, { enabled });
      await queryClient.invalidateQueries({
        queryKey: queryKeys.settings.modelConfigs,
      });
    } catch (e) {
      setFeedback({ kind: "err", text: (e as Error).message });
    } finally {
      setToggling((old) => ({ ...old, [config.id]: false }));
    }
  }

  async function handleTestRow(id: number) {
    setRowTests((prev) => ({ ...prev, [id]: { testing: true } }));
    try {
      const result = await api.testModelConfig(id);
      setRowTests((prev) => ({
        ...prev,
        [id]: { testing: false, ok: result.ok, message: result.message },
      }));
    } catch (e) {
      setRowTests((prev) => ({
        ...prev,
        [id]: {
          testing: false,
          ok: false,
          message: (e as Error).message,
        },
      }));
    }
  }

  function handleFormSubmit(values: ModelConfigFormValues) {
    setFeedback(null);
    if (formState.open && formState.editing) {
      const payload: ModelConfigUpdateRequest = {
        name: values.name,
        base_url: values.base_url,
        model_name: values.model_name,
        is_judge: values.is_judge,
      };
      if (values.api_key) payload.api_key = values.api_key;
      const id = formState.editing.id;
      setRowTests((old) => ({ ...old, [id]: { testing: false } }));
      updateMutation.mutate({ id, payload });
    } else {
      createMutation.mutate(values);
    }
  }

  const configs = configsQuery.data ?? [];
  const enabledCount = configs.filter((c) => c.enabled).length;

  const status = (
    <p
      role="status"
      aria-live="polite"
      className={cn("text-sm [overflow-wrap:anywhere] empty:hidden pb-3", feedback?.kind === "ok" ? "text-success" : "text-destructive")}
    >
      {feedback?.text}
    </p>
  );

  const editor = formState.open && (
    <>
      <ModelConfigForm
        key={formState.editing?.id ?? "new"}
        editing={formState.editing}
        pending={createMutation.isPending || updateMutation.isPending}
        onSubmit={handleFormSubmit}
        onCancel={() => {
          setFeedback(null);
          setFormState({ open: false });
        }}
      />
      {status}
    </>
  );

  return (
    <section className="grid gap-4 pt-7 md:grid-cols-[minmax(10rem,1fr)_minmax(0,2.5fr)] md:gap-10">
      <div>
        <h2 className="chapter">多模型联合诊断</h2>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          {enabledCount >= 2 ? "各模型独立分析，裁判模型汇总结果。" : "联合诊断至少需要 2 个启用的模型。"}
        </p>
      </div>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
          <span className="text-sm tabular-nums text-muted-foreground">
            {configsQuery.data ? `已启用 ${enabledCount} / ${configs.length}` : "模型列表"}
          </span>
          <Button
            type="button"
            variant="outline"
            disabled={formState.open}
            onClick={() => {
              setFeedback(null);
              setFormState({ open: true, editing: null });
            }}
          >
            <Plus size={16} aria-hidden="true" />
            添加模型
          </Button>
        </div>
        {formState.open && !formState.editing && editor}
        {configsQuery.isLoading ? (
          <div className="space-y-3 py-4">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
          </div>
        ) : configsQuery.error ? (
          <ErrorBanner
            message={`加载多模型配置失败，${configsQuery.error.message}`}
            onRetry={() => configsQuery.refetch()}
          />
        ) : configs.length === 0 && !formState.open ? (
          <p className="py-5 text-sm text-muted-foreground">
            暂无联合诊断模型，单模型诊断使用主模型。
          </p>
        ) : (
          <ul className="divide-y">
            {configs.map((config) => (
              <li key={config.id} className="[content-visibility:auto]">
                {formState.open && formState.editing?.id === config.id ? editor : (
                  <ModelConfigRow
                    config={config}
                    testStatus={rowTests[config.id]}
                    toggling={!!toggling[config.id]}
                    editing={formState.open}
                    onToggleEnabled={(enabled) => handleToggleEnabled(config, enabled)}
                    onEdit={() => {
                      setFeedback(null);
                      setFormState({ open: true, editing: config });
                    }}
                    onDelete={() => setDeletingTarget(config)}
                    onTest={() => handleTestRow(config.id)}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
        {!formState.open && status}
      </div>
      <ConfirmDialog
        open={deletingTarget !== null}
        title="删除模型配置"
        description={`确认删除模型配置「${deletingTarget?.name ?? ""}」？此操作不可恢复。`}
        confirmLabel="确认删除"
        pending={deleteMutation.isPending}
        onConfirm={() => {
          if (deletingTarget) deleteMutation.mutate(deletingTarget.id);
        }}
        onCancel={() => setDeletingTarget(null)}
      />
    </section>
  );
}
