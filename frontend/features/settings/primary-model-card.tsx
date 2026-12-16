"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Loader2, PlugZap, Save } from "lucide-react";

import { ErrorBanner } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { queryKeys } from "@/lib/query/keys";
import type { SettingsUpdateRequest } from "@/lib/types";
import { cn } from "@/lib/utils";

export function PrimaryModelCard() {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<SettingsUpdateRequest>({});
  const [models, setModels] = useState<string[]>([]);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const settingsQuery = useQuery({
    queryKey: queryKeys.settings.primary,
    queryFn: ({ signal }) => api.getSettings(signal),
  });
  const settings = settingsQuery.data;
  const dirty = Object.keys(draft).length > 0;

  useEffect(() => {
    if (!dirty) return;
    function guard(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [dirty]);

  function edit(fields: SettingsUpdateRequest) {
    setDraft((old) => ({ ...old, ...fields }));
    setFeedback(null);
  }

  function onError(error: Error) {
    setFeedback({ ok: false, text: error.message });
  }

  const saveMutation = useMutation({
    mutationFn: (payload: SettingsUpdateRequest) => api.updateSettings(payload),
    onSuccess: (updated) => {
      if (draft.base_url !== undefined || draft.api_key) setModels([]);
      queryClient.setQueryData(queryKeys.settings.primary, updated);
      setDraft({});
      setFeedback({ ok: true, text: "已保存主模型配置。" });
    },
    onError,
  });

  const testMutation = useMutation({
    mutationFn: () => api.testSettings(),
    onSuccess: (result) => setFeedback({ ok: result.ok, text: result.message }),
    onError,
  });

  const fetchModelsMutation = useMutation({
    mutationFn: () => api.listModels(),
    onSuccess: (result) => {
      setModels(result.ok ? result.models : []);
      setFeedback({
        ok: result.ok,
        text: result.ok ? `已拉取 ${result.models.length} 个模型，可在模型名中选择。` : result.message,
      });
    },
    onError,
  });

  const pending = saveMutation.isPending || testMutation.isPending || fetchModelsMutation.isPending;
  if (settingsQuery.error) {
    return (
      <ErrorBanner message={`加载设置失败，${settingsQuery.error.message}`} onRetry={() => settingsQuery.refetch()} />
    );
  }

  if (!settings) {
    return (
      <div aria-label="正在加载主模型…" className="space-y-5 pb-8">
        <Skeleton className="h-6 w-24" />
        {[1, 2, 3].map((key) => <Skeleton key={key} className="h-11 w-full" />)}
      </div>
    );
  }

  const baseUrl = draft.base_url ?? settings.base_url;
  const model = draft.model_name ?? settings.model_name;
  const key = draft.api_key ?? "";

  return (
    <section className="grid gap-5 pb-8 md:grid-cols-[minmax(10rem,1fr)_minmax(0,2.5fr)] md:gap-10">
      <div>
        <h2 className="chapter">主模型</h2>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">用于单题分析、模块诊断和学习建议。</p>
        <div className="mt-3 inline-flex items-center gap-2 rounded-md bg-muted px-2 py-1 text-[13px] text-muted-foreground">
          {settings.source === "db" ? "页面配置" : "环境默认配置"}
        </div>
      </div>
      <form
        className="min-w-0"
        onSubmit={(e) => {
          e.preventDefault();
          if (pending) return;
          setFeedback(null);
          saveMutation.mutate({
            base_url: baseUrl.trim(),
            model_name: model.trim(),
            ...(key.trim() && { api_key: key.trim() }),
          });
        }}
      >
        <fieldset className="min-w-0 space-y-5 text-sm" disabled={pending}>
          <label className="block">
            <span className="font-medium">NewAPI 地址</span>
            <Input
              id="primary-base-url"
              name="base_url"
              type="url"
              pattern="https?://.+"
              title="请填写以 http:// 或 https:// 开头的完整地址"
              spellCheck={false}
              autoComplete="off"
              value={baseUrl}
              onChange={(e) => edit({ base_url: e.target.value })}
              placeholder="https://api.example.com/v1…"
              className="mt-2"
            />
          </label>
          <label className="block">
            <span className="font-medium" translate="no">API Key</span>
            <Input
              id="primary-api-key"
              name="api_key"
              type="password"
              spellCheck={false}
              autoComplete="new-password"
              value={key}
              onChange={(e) => edit({ api_key: e.target.value })}
              placeholder={settings.key_configured ? `${settings.key_masked}（留空保留原密钥）…` : "sk-…"}
              className="mt-2"
            />
          </label>
          <div>
            <label htmlFor="primary-model-name" className="font-medium">模型名</label>
            <div className="mt-2 flex items-center gap-2">
              <Input
                id="primary-model-name"
                name="model_name"
                list={models.length ? "available-models" : undefined}
                spellCheck={false}
                autoComplete="off"
                value={model}
                onChange={(e) => edit({ model_name: e.target.value })}
                placeholder="如 deepseek-chat…"
                className="min-w-0 flex-1"
              />
              <datalist id="available-models">
                {models.map((m) => <option value={m} key={m} />)}
              </datalist>
              <Button
                type="button"
                variant="outline"
                className="shrink-0 px-3"
                onClick={() => {
                  setFeedback(null);
                  fetchModelsMutation.mutate();
                }}
              >
                {fetchModelsMutation.isPending ? <Loader2 size={16} aria-hidden="true" className="animate-spin" /> : <Download size={16} aria-hidden="true" />}
                {fetchModelsMutation.isPending ? "拉取中…" : "拉取模型"}
              </Button>
            </div>
            <p className="mt-2 text-[13px] leading-5 text-muted-foreground">拉取模型和测试连接使用已保存的配置。</p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Button type="submit" disabled={pending}>
              {saveMutation.isPending ? <Loader2 size={16} aria-hidden="true" className="animate-spin" /> : <Save size={16} aria-hidden="true" />}
              {saveMutation.isPending ? "保存中…" : "保存配置"}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setFeedback(null);
                testMutation.mutate();
              }}
            >
              {testMutation.isPending ? <Loader2 size={16} aria-hidden="true" className="animate-spin" /> : <PlugZap size={16} aria-hidden="true" />}
              {testMutation.isPending ? "测试中…" : "测试连接"}
            </Button>
          </div>
        </fieldset>
        <p
          role="status"
          aria-live="polite"
          className={cn("text-sm empty:hidden mt-3 [overflow-wrap:anywhere]", feedback?.ok ? "text-success" : "text-destructive")}
        >
          {feedback?.text}
        </p>
      </form>
    </section>
  );
}
