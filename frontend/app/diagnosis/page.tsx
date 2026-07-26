"use client";

import { useCallback, useEffect, useState } from "react";

import { api } from "@/lib/api";
import { MODULES } from "@/lib/types";
import type {
  BatchDiagnoseResponse,
  IndividualModelResult,
  ModelConfig,
  ModuleDiagnoseResponse,
  MultiModelDiagnoseResponse,
} from "@/lib/types";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";

// ---------- localStorage 持久化 ----------
const HISTORY_KEY = "diagnosis_history";
const MAX_HISTORY = 50;

interface DiagnosisRecord {
  id: string;
  module: string;
  timestamp: string;
  customPrompt: string;
  isMultiModel: boolean;
  data: ModuleDiagnoseResponse;
  multiModelData?: MultiModelDiagnoseResponse;
}

function loadHistory(): DiagnosisRecord[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    return raw ? (JSON.parse(raw) as DiagnosisRecord[]) : [];
  } catch {
    return [];
  }
}

function saveHistory(records: DiagnosisRecord[]) {
  try {
    localStorage.setItem(
      HISTORY_KEY,
      JSON.stringify(records.slice(0, MAX_HISTORY))
    );
  } catch {}
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// ---------- 结果展示组件 ----------
function DiagnosisContent({
  data,
}: {
  data: {
    knowledge_gaps?: string[];
    error_patterns?: string[];
    improvement_plan?: string[];
    weekly_schedule?: string[];
    summary?: string;
  };
}) {
  const gaps = Array.isArray(data.knowledge_gaps) ? data.knowledge_gaps : [];
  const patterns = Array.isArray(data.error_patterns) ? data.error_patterns : [];
  const plans = Array.isArray(data.improvement_plan) ? data.improvement_plan : [];
  const schedule = Array.isArray(data.weekly_schedule) ? data.weekly_schedule : [];
  const summary = typeof data.summary === "string" ? data.summary : "";

  return (
    <div className="space-y-5">
      {summary && (
        <div className="rounded-md bg-muted/50 p-4">
          <h3 className="mb-2 text-sm font-semibold">💡 综合分析</h3>
          <p className="whitespace-pre-wrap text-sm leading-relaxed">{summary}</p>
        </div>
      )}
      {gaps.length > 0 && (
        <div>
          <h3 className="mb-2 text-sm font-semibold text-destructive">🚫 知识盲区</h3>
          <ul className="space-y-1.5 text-sm">
            {gaps.map((g, i) => (
              <li key={i} className="flex gap-2">
                <span className="shrink-0 text-destructive">•</span>
                <span>{String(g)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {patterns.length > 0 && (
        <div>
          <h3 className="mb-2 text-sm font-semibold text-orange-600 dark:text-orange-400">
            ⚠️ 高频错因模式
          </h3>
          <ul className="space-y-1.5 text-sm">
            {patterns.map((p, i) => (
              <li key={i} className="flex gap-2">
                <span className="shrink-0 text-orange-500">•</span>
                <span>{String(p)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {plans.length > 0 && (
        <div>
          <h3 className="mb-2 text-sm font-semibold text-green-600 dark:text-green-400">
            🎯 针对性提升方案
          </h3>
          <ol className="list-inside list-decimal space-y-1.5 text-sm">
            {plans.map((p, i) => (
              <li key={i}>{String(p)}</li>
            ))}
          </ol>
        </div>
      )}
      {schedule.length > 0 && (
        <div>
          <h3 className="mb-2 text-sm font-semibold text-blue-600 dark:text-blue-400">
            📅 一周训练计划
          </h3>
          <ol className="list-inside list-decimal space-y-1.5 text-sm">
            {schedule.map((d, i) => (
              <li key={i}>{String(d)}</li>
            ))}
          </ol>
        </div>
      )}
      {!summary && gaps.length === 0 && patterns.length === 0 && (
        <p className="text-sm text-muted-foreground">
          诊断返回数据为空，请尝试换一个模块或调整自定义提示词后重试。
        </p>
      )}
    </div>
  );
}

function IndividualResultsSection({
  results,
}: {
  results: IndividualModelResult[];
}) {
  const [expandedIdx, setExpandedIdx] = useState<number | null>(null);

  if (!results || results.length === 0) return null;

  return (
    <div className="mt-4 space-y-2">
      <h3 className="text-sm font-semibold text-muted-foreground">
        📋 各模型独立分析（点击展开）
      </h3>
      {results.map((r, i) => {
        const isOpen = expandedIdx === i;
        const hasError = !!r.error;
        return (
          <div key={i} className="rounded-md border">
            <button
              className="flex w-full items-center justify-between px-3 py-2 text-sm hover:bg-muted/40"
              onClick={() => setExpandedIdx(isOpen ? null : i)}
            >
              <div className="flex items-center gap-2">
                <span>{isOpen ? "▾" : "▸"}</span>
                <span className="font-medium">
                  {r.config_name || r.model_name}
                </span>
                <Badge variant="secondary" className="text-xs">
                  {r.model_name}
                </Badge>
                {hasError && (
                  <Badge variant="destructive" className="text-xs">
                    失败
                  </Badge>
                )}
              </div>
            </button>
            {isOpen && (
              <div className="border-t px-4 py-3">
                {hasError ? (
                  <p className="text-sm text-destructive">错误: {r.error}</p>
                ) : (
                  <DiagnosisContent data={r} />
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function BatchResultCard({ data }: { data: BatchDiagnoseResponse }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">🔄 批量诊断完成</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-3 gap-4 text-center">
          <div className="rounded-md bg-muted/50 p-3">
            <div className="text-2xl font-bold">{data.total}</div>
            <div className="text-xs text-muted-foreground">待诊断</div>
          </div>
          <div className="rounded-md bg-green-50 p-3 dark:bg-green-950/30">
            <div className="text-2xl font-bold text-green-600 dark:text-green-400">
              {data.diagnosed}
            </div>
            <div className="text-xs text-muted-foreground">已完成</div>
          </div>
          {data.failed > 0 && (
            <div className="rounded-md bg-red-50 p-3 dark:bg-red-950/30">
              <div className="text-2xl font-bold text-destructive">
                {data.failed}
              </div>
              <div className="text-xs text-muted-foreground">失败</div>
            </div>
          )}
        </div>
        {data.diagnosed > 0 && (
          <p className="mt-3 text-sm text-muted-foreground">
            ✅ 已完成 {data.diagnosed} 道题的诊断，可在错题本中查看详情。
          </p>
        )}
        {data.total === 0 && (
          <p className="mt-3 text-sm text-muted-foreground">
            该模块所有错题均已诊断，无需重复操作。
          </p>
        )}
      </CardContent>
    </Card>
  );
}

// ---------- 主页面 ----------
export default function DiagnosisPage() {
  const [module, setModule] = useState<string>(MODULES[0]);
  const [customPrompt, setCustomPrompt] = useState("");

  const [moduleLoading, setModuleLoading] = useState(false);
  const [batchLoading, setBatchLoading] = useState(false);
  const [batchResult, setBatchResult] = useState<BatchDiagnoseResponse | null>(
    null
  );
  const [error, setError] = useState<string | null>(null);

  // 多模型
  const [modelConfigs, setModelConfigs] = useState<ModelConfig[]>([]);
  const [useMultiModel, setUseMultiModel] = useState(false);
  const multiModelAvailable =
    modelConfigs.filter((c) => c.enabled).length >= 2;

  // 历史记录
  const [history, setHistory] = useState<DiagnosisRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const selectedRecord = history.find((r) => r.id === selectedId) || null;

  useEffect(() => {
    const saved = loadHistory();
    setHistory(saved);
    if (saved.length > 0) setSelectedId(saved[0].id);
    api
      .listModelConfigs()
      .then(setModelConfigs)
      .catch(() => {});
  }, []);

  const runModuleDiagnose = useCallback(async () => {
    setModuleLoading(true);
    setError(null);
    try {
      let record: DiagnosisRecord;

      if (useMultiModel && multiModelAvailable) {
        const res = await api.multiModelDiagnose({
          module,
          custom_prompt: customPrompt || undefined,
        });
        record = {
          id: Date.now().toString(),
          module,
          timestamp: new Date().toISOString(),
          customPrompt,
          isMultiModel: true,
          data: {
            module: res.module,
            total_wrong: res.total_wrong,
            knowledge_gaps: res.knowledge_gaps,
            error_patterns: res.error_patterns,
            improvement_plan: res.improvement_plan,
            weekly_schedule: res.weekly_schedule,
            summary: res.summary,
            model_used: res.model_used,
          },
          multiModelData: res,
        };
      } else {
        const res = await api.moduleDiagnose({
          module,
          custom_prompt: customPrompt || undefined,
        });
        record = {
          id: Date.now().toString(),
          module,
          timestamp: new Date().toISOString(),
          customPrompt,
          isMultiModel: false,
          data: res,
        };
      }

      const updated = [record, ...history].slice(0, MAX_HISTORY);
      setHistory(updated);
      setSelectedId(record.id);
      saveHistory(updated);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setModuleLoading(false);
    }
  }, [module, customPrompt, history, useMultiModel, multiModelAvailable]);

  const runBatchDiagnose = useCallback(async () => {
    setBatchLoading(true);
    setError(null);
    setBatchResult(null);
    try {
      const res = await api.batchDiagnose({
        module,
        custom_prompt: customPrompt || undefined,
      });
      setBatchResult(res);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBatchLoading(false);
    }
  }, [module, customPrompt]);

  const deleteRecord = useCallback(
    (id: string) => {
      const updated = history.filter((r) => r.id !== id);
      setHistory(updated);
      saveHistory(updated);
      if (selectedId === id)
        setSelectedId(updated.length > 0 ? updated[0].id : null);
    },
    [history, selectedId]
  );

  const clearHistory = useCallback(() => {
    if (!confirm("确认清空全部诊断历史？")) return;
    setHistory([]);
    setSelectedId(null);
    saveHistory([]);
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">模块诊断</h1>
        <p className="text-sm text-muted-foreground">
          选择一个模块，进行综合诊断（全局分析）或批量逐题诊断
        </p>
      </div>

      {/* 操作区 */}
      <Card>
        <CardContent className="space-y-4 pt-6">
          <div className="flex flex-wrap items-end gap-4">
            <div className="w-48">
              <label className="mb-1 block text-xs font-medium text-muted-foreground">
                选择模块
              </label>
              <Select
                value={module}
                onChange={(e) => setModule(e.target.value)}
              >
                {MODULES.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </Select>
            </div>

            {/* 多模型开关 */}
            {multiModelAvailable && (
              <label className="flex items-center gap-2 text-sm pb-1">
                <input
                  type="checkbox"
                  checked={useMultiModel}
                  onChange={(e) => setUseMultiModel(e.target.checked)}
                />
                <span>🤖 多模型联合诊断</span>
                <span className="text-xs text-muted-foreground">
                  ({modelConfigs.filter((c) => c.enabled).length} 个模型协作)
                </span>
              </label>
            )}
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground">
              自定义诊断提示词（可选）
            </label>
            <textarea
              className="w-full rounded-md border bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
              rows={2}
              placeholder={'例：请重点分析"逻辑填空"类题目的错因规律…'}
              value={customPrompt}
              onChange={(e) => setCustomPrompt(e.target.value)}
            />
          </div>

          <div className="flex flex-wrap gap-3 pt-2">
            <Button
              onClick={runModuleDiagnose}
              disabled={moduleLoading || batchLoading}
            >
              {moduleLoading
                ? useMultiModel
                  ? "⏳ 多模型分析中…（约 1-3 分钟）"
                  : "⏳ 综合分析中…（约 30-120 秒）"
                : useMultiModel
                ? "🤖 开始多模型诊断"
                : "📊 开始综合诊断"}
            </Button>
            <Button
              onClick={runBatchDiagnose}
              disabled={batchLoading || moduleLoading}
              variant="outline"
            >
              {batchLoading
                ? "⏳ 批量诊断中…请耐心等待"
                : "🔄 开始批量诊断"}
            </Button>
          </div>
        </CardContent>
      </Card>

      {error && (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </div>
      )}

      {batchResult && <BatchResultCard data={batchResult} />}

      {/* 两列布局：左侧历史 | 右侧详情 */}
      {history.length > 0 && (
        <div className="grid gap-6 lg:grid-cols-[280px_1fr]">
          {/* 左侧历史列表 */}
          <Card className="h-fit">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <CardTitle className="text-sm">📋 诊断历史</CardTitle>
                <button
                  className="text-xs text-muted-foreground hover:text-destructive"
                  onClick={clearHistory}
                >
                  清空
                </button>
              </div>
            </CardHeader>
            <CardContent className="max-h-[500px] space-y-1 overflow-y-auto p-3 pt-0">
              {history.map((record) => (
                <div
                  key={record.id}
                  className={`group flex cursor-pointer items-start justify-between rounded-md px-2.5 py-2 text-sm transition-colors hover:bg-muted ${
                    selectedId === record.id
                      ? "bg-muted ring-1 ring-ring/20"
                      : ""
                  }`}
                  onClick={() => setSelectedId(record.id)}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <Badge
                        variant="secondary"
                        className="shrink-0 text-xs"
                      >
                        {record.module}
                      </Badge>
                      {record.isMultiModel && (
                        <Badge className="bg-purple-100 text-purple-800 dark:bg-purple-900/30 dark:text-purple-300 shrink-0 text-xs">
                          多模型
                        </Badge>
                      )}
                    </div>
                    <div className="mt-1 text-xs text-muted-foreground">
                      {formatTime(record.timestamp)} ·{" "}
                      {record.data.total_wrong} 题
                    </div>
                    {record.customPrompt && (
                      <div className="mt-0.5 truncate text-xs text-muted-foreground/70">
                        提示：{record.customPrompt}
                      </div>
                    )}
                  </div>
                  <button
                    className="ml-1 shrink-0 p-1 text-xs text-muted-foreground opacity-0 hover:text-destructive group-hover:opacity-100"
                    onClick={(e) => {
                      e.stopPropagation();
                      deleteRecord(record.id);
                    }}
                  >
                    ✕
                  </button>
                </div>
              ))}
            </CardContent>
          </Card>

          {/* 右侧详情 */}
          <Card>
            {selectedRecord ? (
              <>
                <CardHeader>
                  <CardTitle className="text-base">
                    {selectedRecord.isMultiModel ? "🤖" : "📊"}{" "}
                    {selectedRecord.data.module} — 综合诊断报告
                  </CardTitle>
                  <div className="flex flex-wrap gap-1.5 text-xs text-muted-foreground">
                    <span>{formatTime(selectedRecord.timestamp)}</span>
                    <span>·</span>
                    <span>共分析 {selectedRecord.data.total_wrong} 道错题</span>
                    {selectedRecord.data.model_used && (
                      <>
                        <span>·</span>
                        <span>模型: {selectedRecord.data.model_used}</span>
                      </>
                    )}
                    {selectedRecord.isMultiModel &&
                      selectedRecord.multiModelData && (
                        <>
                          <span>·</span>
                          <span>
                            {selectedRecord.multiModelData.models_used.length}{" "}
                            个模型协作
                          </span>
                          {selectedRecord.multiModelData.judge_model && (
                            <>
                              <span>·</span>
                              <span>
                                裁判:{" "}
                                {selectedRecord.multiModelData.judge_model}
                              </span>
                            </>
                          )}
                        </>
                      )}
                  </div>
                  {selectedRecord.customPrompt && (
                    <p className="text-xs text-muted-foreground/70 mt-1">
                      自定义提示词: &quot;{selectedRecord.customPrompt}&quot;
                    </p>
                  )}
                  {/* 参与模型标签 */}
                  {selectedRecord.isMultiModel &&
                    selectedRecord.multiModelData &&
                    selectedRecord.multiModelData.models_used.length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-2">
                        {selectedRecord.multiModelData.models_used.map(
                          (name) => (
                            <Badge
                              key={name}
                              variant="outline"
                              className="text-xs"
                            >
                              {name}
                            </Badge>
                          )
                        )}
                      </div>
                    )}
                </CardHeader>
                <CardContent>
                  <DiagnosisContent data={selectedRecord.data} />

                  {/* 多模型：各模型独立分析 */}
                  {selectedRecord.isMultiModel &&
                    selectedRecord.multiModelData &&
                    selectedRecord.multiModelData.individual_results.length >
                      0 && (
                      <IndividualResultsSection
                        results={
                          selectedRecord.multiModelData.individual_results
                        }
                      />
                    )}
                </CardContent>
              </>
            ) : (
              <CardContent className="py-10 text-center text-sm text-muted-foreground">
                选择左侧一条诊断记录查看详情
              </CardContent>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
