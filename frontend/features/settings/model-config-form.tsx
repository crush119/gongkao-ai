"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Loader2, Save } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ModelConfig, ModelConfigCreateRequest } from "@/lib/types";

export type ModelConfigFormValues = ModelConfigCreateRequest;

export function ModelConfigForm({ editing, pending, onSubmit, onCancel }: {
  editing: ModelConfig | null;
  pending: boolean;
  onSubmit: (values: ModelConfigFormValues) => void;
  onCancel: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    heading.current?.focus();
  }, []);

  useEffect(() => {
    if (!dirty) return;
    function guard(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [dirty]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const data = new FormData(event.currentTarget);
    const read = (name: string) => String(data.get(name) || "").trim();
    onSubmit({
      name: read("name"),
      model_name: read("model_name"),
      api_key: read("api_key"),
      base_url: read("base_url"),
      is_judge: data.has("is_judge"),
    });
  }

  return (
    <form className="py-5" onSubmit={submit} onChange={() => setDirty(true)}>
      <h3 ref={heading} tabIndex={-1} className="mb-4 scroll-mt-24 font-semibold">
        {editing ? "编辑模型" : "添加新模型"}
      </h3>
      <fieldset disabled={pending} className="min-w-0 space-y-4 text-sm">
        <div className="grid gap-4 sm:grid-cols-2">
          <label>
            配置名称
            <Input
              id="mc-name"
              name="name"
              autoComplete="off"
              defaultValue={editing?.name}
              placeholder="如 DeepSeek 分析…"
              className="mt-2"
              required
              pattern=".*\S.*"
            />
          </label>
          <label>
            模型名
            <Input
              id="mc-model"
              name="model_name"
              spellCheck={false}
              autoComplete="off"
              defaultValue={editing?.model_name}
              placeholder="如 deepseek-chat…"
              className="mt-2"
              required
              pattern=".*\S.*"
            />
          </label>
        </div>
        <label className="block">
          API 地址
          <Input
            id="mc-url"
            name="base_url"
            type="url"
            pattern="https?://.+"
            title="请填写以 http:// 或 https:// 开头的完整地址"
            spellCheck={false}
            autoComplete="off"
            defaultValue={editing?.base_url}
            placeholder="https://api.example.com/v1…"
            className="mt-2"
            required
          />
        </label>
        <label className="block">
          <span translate="no">API Key</span> {editing && <span className="text-muted-foreground">（留空保留原密钥）</span>}
          <Input
            id="mc-key"
            name="api_key"
            type="password"
            spellCheck={false}
            autoComplete="new-password"
            required={!editing}
            pattern=".*\S.*"
            placeholder={editing?.key_masked || "sk-…"}
            className="mt-2"
          />
        </label>
        <label className="flex min-h-11 cursor-pointer items-center gap-2">
          <input
            type="checkbox"
            name="is_judge"
            defaultChecked={editing?.is_judge}
            className="h-4 w-4 shrink-0"
          />
          设为裁判模型，汇总各模型的分析结果
        </label>
        <div className="flex gap-2">
          <Button type="submit">
            {pending ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Save size={16} aria-hidden="true" />}
            {pending ? "保存中…" : editing ? "更新模型" : "保存模型"}
          </Button>
          <Button type="button" variant="outline" onClick={onCancel}>取消</Button>
        </div>
      </fieldset>
    </form>
  );
}
