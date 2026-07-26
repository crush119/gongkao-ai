"use client";

import { useCallback, useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { api } from "@/lib/api";
import type { AppSettings, ModelConfig } from "@/lib/types";

// ---------- 多模型配置行 ----------
function ModelConfigRow({
  config,
  onUpdate,
  onDelete,
  onTest,
}: {
  config: ModelConfig;
  onUpdate: () => void;
  onDelete: () => void;
  onTest: (id: number) => void;
}) {
  return (
    <div className="flex items-center gap-3 rounded-md border px-3 py-2">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="font-medium text-sm">{config.name}</span>
          <Badge variant="secondary" className="text-xs">
            {config.model_name}
          </Badge>
          {config.is_judge && (
            <Badge className="bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300 text-xs">
              裁判
            </Badge>
          )}
          {!config.enabled && (
            <Badge variant="outline" className="text-xs text-muted-foreground">
              已禁用
            </Badge>
          )}
        </div>
        <div className="text-xs text-muted-foreground mt-0.5 truncate">
          {config.base_url} · Key: {config.key_masked || "未配置"}
        </div>
      </div>
      <div className="flex shrink-0 gap-1">
        <Button
          size="sm"
          variant="ghost"
          className="h-7 px-2 text-xs"
          onClick={() => onTest(config.id)}
        >
          测试
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="h-7 px-2 text-xs"
          onClick={onUpdate}
        >
          编辑
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="h-7 px-2 text-xs text-destructive hover:text-destructive"
          onClick={onDelete}
        >
          删除
        </Button>
      </div>
    </div>
  );
}

export default function SettingsPage() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [modelName, setModelName] = useState("");
  const [models, setModels] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [msg, setMsg] = useState<{ kind: string; text: string } | null>(null);

  // 多模型配置
  const [modelConfigs, setModelConfigs] = useState<ModelConfig[]>([]);
  const [showAddForm, setShowAddForm] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [mcName, setMcName] = useState("");
  const [mcBaseUrl, setMcBaseUrl] = useState("");
  const [mcApiKey, setMcApiKey] = useState("");
  const [mcModelName, setMcModelName] = useState("");
  const [mcIsJudge, setMcIsJudge] = useState(false);
  const [mcMsg, setMcMsg] = useState<{ kind: string; text: string } | null>(
    null
  );

  const loadModelConfigs = useCallback(() => {
    api
      .listModelConfigs()
      .then(setModelConfigs)
      .catch(() => {});
  }, []);

  useEffect(() => {
    api
      .getSettings()
      .then((s) => {
        setSettings(s);
        setBaseUrl(s.base_url);
        setModelName(s.model_name);
      })
      .catch((e) => setMsg({ kind: "err", text: e.message }))
      .finally(() => setLoading(false));
    loadModelConfigs();
  }, [loadModelConfigs]);

  async function handleSave() {
    setSaving(true);
    setMsg(null);
    try {
      const payload: Record<string, string> = {
        base_url: baseUrl,
        model_name: modelName,
      };
      if (apiKey) payload.api_key = apiKey;
      const updated = await api.updateSettings(payload);
      setSettings(updated);
      setApiKey("");
      setMsg({ kind: "ok", text: "已保存，即时生效。" });
    } catch (e) {
      setMsg({ kind: "err", text: (e as Error).message });
    } finally {
      setSaving(false);
    }
  }

  async function handleTest() {
    setTesting(true);
    setMsg(null);
    try {
      const r = await api.testSettings();
      setMsg({ kind: r.ok ? "ok" : "err", text: r.message });
    } catch (e) {
      setMsg({ kind: "err", text: (e as Error).message });
    } finally {
      setTesting(false);
    }
  }

  async function handleFetchModels() {
    setFetchingModels(true);
    setMsg(null);
    try {
      const r = await api.listModels();
      if (r.ok) {
        setModels(r.models);
        if (modelName && !r.models.includes(modelName)) {
          setModels([modelName, ...r.models]);
        }
        setMsg({ kind: "ok", text: `拉取到 ${r.models.length} 个模型。` });
      } else {
        setMsg({ kind: "err", text: r.message });
      }
    } catch (e) {
      setMsg({ kind: "err", text: (e as Error).message });
    } finally {
      setFetchingModels(false);
    }
  }

  function resetMcForm() {
    setMcName("");
    setMcBaseUrl("");
    setMcApiKey("");
    setMcModelName("");
    setMcIsJudge(false);
    setEditingId(null);
    setShowAddForm(false);
  }

  function startEdit(config: ModelConfig) {
    setMcName(config.name);
    setMcBaseUrl(config.base_url);
    setMcApiKey("");
    setMcModelName(config.model_name);
    setMcIsJudge(config.is_judge);
    setEditingId(config.id);
    setShowAddForm(true);
  }

  async function handleMcSave() {
    setMcMsg(null);
    try {
      if (editingId) {
        const payload: Record<string, unknown> = {
          name: mcName,
          base_url: mcBaseUrl,
          model_name: mcModelName,
          is_judge: mcIsJudge,
        };
        if (mcApiKey) payload.api_key = mcApiKey;
        await api.updateModelConfig(editingId, payload);
        setMcMsg({ kind: "ok", text: "已更新。" });
      } else {
        if (!mcName || !mcBaseUrl || !mcApiKey || !mcModelName) {
          setMcMsg({ kind: "err", text: "请填写所有必填字段。" });
          return;
        }
        await api.createModelConfig({
          name: mcName,
          base_url: mcBaseUrl,
          api_key: mcApiKey,
          model_name: mcModelName,
          is_judge: mcIsJudge,
        });
        setMcMsg({ kind: "ok", text: "已添加。" });
      }
      resetMcForm();
      loadModelConfigs();
    } catch (e) {
      setMcMsg({ kind: "err", text: (e as Error).message });
    }
  }

  async function handleMcDelete(id: number) {
    if (!confirm("确认删除该模型配置？")) return;
    try {
      await api.deleteModelConfig(id);
      loadModelConfigs();
    } catch (e) {
      setMcMsg({ kind: "err", text: (e as Error).message });
    }
  }

  async function handleMcTest(id: number) {
    setMcMsg(null);
    try {
      const r = await api.testModelConfig(id);
      setMcMsg({ kind: r.ok ? "ok" : "err", text: r.message });
    } catch (e) {
      setMcMsg({ kind: "err", text: (e as Error).message });
    }
  }

  async function handleToggleEnabled(config: ModelConfig) {
    try {
      await api.updateModelConfig(config.id, { enabled: !config.enabled });
      loadModelConfigs();
    } catch (e) {
      setMcMsg({ kind: "err", text: (e as Error).message });
    }
  }

  if (loading) return <div className="text-muted-foreground">加载中…</div>;

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">设置</h1>
        <p className="text-sm text-muted-foreground">
          配置 NewAPI 连接。API Key 存储在后端本地数据库，页面只显示掩码。
        </p>
      </div>

      {/* 主模型配置 */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">LLM / NewAPI 配置（主模型）</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div>
            <label className="mb-1 block text-sm font-medium">
              NewAPI 地址 (base_url)
            </label>
            <Input
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="https://your-newapi.com/v1"
            />
          </div>

          <div>
            <label className="mb-1 block text-sm font-medium">API Key</label>
            <Input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={
                settings?.key_configured
                  ? `已配置（${settings.key_masked}），留空则不修改`
                  : "sk-..."
              }
            />
          </div>

          <div>
            <label className="mb-1 block text-sm font-medium">模型名</label>
            <div className="flex gap-2">
              {models.length > 0 ? (
                <Select
                  value={modelName}
                  onChange={(e) => setModelName(e.target.value)}
                  className="flex-1"
                >
                  {models.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </Select>
              ) : (
                <Input
                  value={modelName}
                  onChange={(e) => setModelName(e.target.value)}
                  placeholder="gpt-4o / deepseek-chat"
                  className="flex-1"
                />
              )}
              <Button
                variant="outline"
                onClick={handleFetchModels}
                disabled={fetchingModels}
              >
                {fetchingModels ? "拉取中…" : "拉取模型"}
              </Button>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              先保存好地址与 API Key，再点「拉取模型」；也可直接手动输入。
            </p>
          </div>

          <div className="flex gap-3 pt-2">
            <Button onClick={handleSave} disabled={saving}>
              {saving ? "保存中…" : "保存"}
            </Button>
            <Button variant="outline" onClick={handleTest} disabled={testing}>
              {testing ? "测试中…" : "测试连接"}
            </Button>
          </div>

          {msg && (
            <div
              className={
                msg.kind === "ok"
                  ? "text-sm text-green-600"
                  : "text-sm text-destructive"
              }
            >
              {msg.text}
            </div>
          )}
        </CardContent>
      </Card>

      {/* 多模型配置 */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-base">
                🤖 多模型配置（联合诊断）
              </CardTitle>
              <p className="text-xs text-muted-foreground mt-1">
                配置 2 个以上模型后，可在模块诊断页面开启多模型联合诊断
              </p>
            </div>
            <Button
              size="sm"
              onClick={() => {
                resetMcForm();
                setShowAddForm(true);
              }}
            >
              + 添加模型
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {modelConfigs.length === 0 && !showAddForm && (
            <p className="text-sm text-muted-foreground py-4 text-center">
              暂未配置多模型。点击「+ 添加模型」开始配置。
            </p>
          )}

          {modelConfigs.map((config) => (
            <ModelConfigRow
              key={config.id}
              config={config}
              onUpdate={() => startEdit(config)}
              onDelete={() => handleMcDelete(config.id)}
              onTest={handleMcTest}
            />
          ))}

          {/* 添加/编辑表单 */}
          {showAddForm && (
            <div className="rounded-md border bg-muted/30 p-4 space-y-3">
              <div className="text-sm font-medium">
                {editingId ? "编辑模型配置" : "添加新模型"}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium">
                    配置名称
                  </label>
                  <Input
                    value={mcName}
                    onChange={(e) => setMcName(e.target.value)}
                    placeholder="如：DeepSeek 分析"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">
                    模型名
                  </label>
                  <Input
                    value={mcModelName}
                    onChange={(e) => setMcModelName(e.target.value)}
                    placeholder="deepseek-chat"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium">
                  API 地址 (base_url)
                </label>
                <Input
                  value={mcBaseUrl}
                  onChange={(e) => setMcBaseUrl(e.target.value)}
                  placeholder="https://api.deepseek.com/v1"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium">
                  API Key
                </label>
                <Input
                  type="password"
                  value={mcApiKey}
                  onChange={(e) => setMcApiKey(e.target.value)}
                  placeholder={editingId ? "留空则不修改" : "sk-..."}
                />
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={mcIsJudge}
                  onChange={(e) => setMcIsJudge(e.target.checked)}
                />
                设为裁判模型（综合其他模型的分析结果）
              </label>
              <div className="flex gap-2 pt-1">
                <Button size="sm" onClick={handleMcSave}>
                  {editingId ? "更新" : "添加"}
                </Button>
                <Button size="sm" variant="outline" onClick={resetMcForm}>
                  取消
                </Button>
              </div>
            </div>
          )}

          {mcMsg && (
            <div
              className={
                mcMsg.kind === "ok"
                  ? "text-sm text-green-600"
                  : "text-sm text-destructive"
              }
            >
              {mcMsg.text}
            </div>
          )}

          {modelConfigs.filter((c) => c.enabled).length >= 2 && (
            <div className="rounded-md bg-blue-50 dark:bg-blue-950/30 px-3 py-2 text-xs text-blue-700 dark:text-blue-300">
              ✅ 已配置 {modelConfigs.filter((c) => c.enabled).length}{" "}
              个模型，可在「模块诊断」页面开启多模型联合诊断。
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
