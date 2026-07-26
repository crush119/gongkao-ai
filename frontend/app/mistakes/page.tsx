"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import { api } from "@/lib/api";
import { Question } from "@/lib/types";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DiagnosisCard } from "@/components/diagnosis-card";

// options 字段是 JSON 字符串，解析成 { A: "...", B: "..." }
function parseOptions(raw?: string | null): Record<string, string> | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw);
    return v && typeof v === "object" ? (v as Record<string, string>) : null;
  } catch {
    return null;
  }
}

// knowledge_tag 形如 "逻辑填空、词的辨析-搭配对象"，取第一段作为细分题型
function subTypeOf(q: Question): string {
  const tag = (q.knowledge_tag || "").split(/[、,，]/)[0].trim();
  return tag || "未分类";
}

function OptionList({ options }: { options?: string | null }) {
  const opts = parseOptions(options);
  if (!opts) return null;
  return (
    <div className="space-y-1 text-sm">
      {Object.entries(opts).map(([k, v]) => (
        <div key={k}>
          <span className="font-medium">{k}.</span>{" "}
          <RichText html={v} />
        </div>
      ))}
    </div>
  );
}

// 安全渲染含公式图片的文本。只放行粉笔公式图床的 <img>，防 XSS。
function RichText({ html }: { html?: string | null }) {
  if (!html) return null;
  const safe = String(html)
    .replace(/<img\b([^>]*)>/gi, (_tag, attrs: string) => {
      const m = attrs.match(/src=["']([^"']+)["']/i);
      if (!m) return "";
      const src = m[1];
      if (!/^https?:\/\/[\w.-]*(fb|fenbi|fenbike)/i.test(src)) return "";
      return '<img src="' + src + '" class="inline-block align-middle max-h-24" />';
    })
    .replace(/<(?!img\b)[^>]*>/gi, "");
  if (!safe.includes("<img")) {
    return <span>{safe}</span>;
  }
  return <span dangerouslySetInnerHTML={{ __html: safe }} />;
}

export default function MistakesPage() {
  const [items, setItems] = useState<Question[]>([]);
  const [onlyWrong, setOnlyWrong] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Question | null>(null);
  const [diagnosing, setDiagnosing] = useState(false);
  const [customPrompt, setCustomPrompt] = useState("");
  // 记录哪些模块 / 题型文件夹是展开的
  const [openModules, setOpenModules] = useState<Record<string, boolean>>({});
  const [openTypes, setOpenTypes] = useState<Record<string, boolean>>({});

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    api
      .listQuestions({ only_wrong: onlyWrong, limit: 100 })
      .then(setItems)
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoading(false));
  }, [onlyWrong]);

  useEffect(() => {
    load();
  }, [load]);

  // 两级分组：模块 -> 细分题型 -> 题目
  const grouped = useMemo(() => {
    const g: Record<string, Record<string, Question[]>> = {};
    for (const q of items) {
      const mod = q.module || "未分类";
      const sub = subTypeOf(q);
      if (!g[mod]) g[mod] = {};
      if (!g[mod][sub]) g[mod][sub] = [];
      g[mod][sub].push(q);
    }
    return g;
  }, [items]);

  async function openDetail(id: number) {
    try {
      const q = await api.getQuestion(id);
      setSelected(q);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function runDiagnose(id: number) {
    setDiagnosing(true);
    try {
      await api.diagnose({
        question_id: id,
        custom_prompt: customPrompt || undefined,
      });
      const q = await api.getQuestion(id);
      setSelected(q);
      load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setDiagnosing(false);
    }
  }

  async function remove(id: number) {
    if (!confirm("确认删除这道错题？")) return;
    await api.deleteQuestion(id);
    if (selected?.id === id) setSelected(null);
    load();
  }

  async function clearModule(mod: string) {
    if (!confirm(`确认清空「${mod}」模块的全部错题？此操作不可恢复。`)) return;
    try {
      await api.deleteByModule(mod);
      if (selected && selected.module === mod) setSelected(null);
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">错题本</h1>
        <p className="text-sm text-muted-foreground">
          按「模块 → 题型」文件夹归类，点击题目查看详情与 AI 解析
        </p>
      </div>

      <label className="flex items-center gap-2 text-sm text-muted-foreground">
        <input
          type="checkbox"
          checked={onlyWrong}
          onChange={(e) => setOnlyWrong(e.target.checked)}
        />
        仅看错题
      </label>

      {error && (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        {/* 左侧：模块 -> 题型 折叠树 */}
        <div className="space-y-2">
          {loading && <p className="text-sm text-muted-foreground">加载中…</p>}
          {!loading && items.length === 0 && (
            <p className="text-sm text-muted-foreground">
              暂无错题，去「录入/诊断」或用插件同步。
            </p>
          )}

          {Object.entries(grouped).map(([mod, subs]) => {
            const modCount = Object.values(subs).reduce(
              (n, arr) => n + arr.length,
              0
            );
            const modOpen = openModules[mod] ?? true;
            return (
              <div key={mod} className="rounded-md border">
                <div className="flex w-full items-center justify-between px-3 py-2 text-sm font-medium hover:bg-muted/50">
                  <button
                    className="flex flex-1 items-center gap-1 text-left"
                    onClick={() => {
                      setOpenModules((s) => ({ ...s, [mod]: !modOpen }));
                      setSelected(null);
                    }}
                  >
                    <span>{modOpen ? "▾" : "▸"} {mod}</span>
                    <Badge variant="secondary" className="ml-1">{modCount}</Badge>
                  </button>
                  <button
                    className="ml-2 rounded px-2 py-0.5 text-xs text-destructive hover:bg-destructive/10"
                    onClick={() => clearModule(mod)}
                  >
                    清空
                  </button>
                </div>

                {modOpen && (
                  <div className="border-t">
                    {Object.entries(subs).map(([sub, qs]) => {
                      const key = mod + "/" + sub;
                      const typeOpen = openTypes[key] ?? false;
                      return (
                        <div key={key} className="border-b last:border-b-0">
                          <button
                            className="flex w-full items-center justify-between px-5 py-2 text-sm hover:bg-muted/40"
                            onClick={() =>
                              setOpenTypes((s) => ({ ...s, [key]: !typeOpen }))
                            }
                          >
                            <span className="text-muted-foreground">
                              {typeOpen ? "▾" : "▸"} {sub}
                            </span>
                            <span className="text-xs text-muted-foreground">
                              {qs.length}
                            </span>
                          </button>

                          {typeOpen && (
                            <div className="space-y-1 px-3 pb-2">
                              {qs.map((q) => (
                                <button
                                  key={q.id}
                                  className={`block w-full rounded px-2 py-1.5 text-left text-sm hover:bg-muted ${
                                    selected?.id === q.id ? "bg-muted" : ""
                                  }`}
                                  onClick={() => openDetail(q.id)}
                                >
                                  <span className="line-clamp-1">
                                    {q.content}
                                  </span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* 右侧：题目详情 */}
        <div className="space-y-4">
          {!selected && (
            <Card>
              <CardContent className="py-10 text-center text-sm text-muted-foreground">
                选择左侧一道题查看详情
              </CardContent>
            </Card>
          )}
          {selected && (
            <>
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">题目详情</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="whitespace-pre-wrap text-sm leading-relaxed">
                    <RichText html={selected.content} />
                  </div>
                  <OptionList options={selected.options} />
                  <div className="flex flex-wrap gap-4 text-sm text-muted-foreground">
                    {selected.user_answer && (
                      <span>你的答案：{selected.user_answer}</span>
                    )}
                    {selected.correct_answer && (
                      <span>正确答案：{selected.correct_answer}</span>
                    )}
                    {selected.time_spent != null && (
                      <span>用时：{selected.time_spent}s</span>
                    )}
                  </div>

                  {selected.explanation && (
                    <div className="rounded-md bg-muted/50 p-3">
                      <div className="mb-1 text-xs font-medium text-muted-foreground">
                        官方解析
                      </div>
                      <div className="whitespace-pre-wrap text-sm leading-relaxed">
                        <RichText html={selected.explanation} />
                      </div>
                    </div>
                  )}

                  <div className="flex gap-2 pt-1">
                    <Button
                      size="sm"
                      onClick={() => runDiagnose(selected.id)}
                      disabled={diagnosing}
                    >
                      {diagnosing
                        ? "诊断中…"
                        : selected.diagnosis
                        ? "重新诊断"
                        : "AI 诊断"}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => remove(selected.id)}
                    >
                      删除
                    </Button>
                  </div>

                  {/* 自定义诊断提示词 */}
                  <div className="pt-2">
                    <label className="mb-1 block text-xs font-medium text-muted-foreground">
                      自定义诊断提示词（可选，如：博主的解题框架）
                    </label>
                    <textarea
                      className="w-full rounded-md border bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                      rows={3}
                      placeholder={'例：请用"主体分析法"分析这道题，先找主体再匹配选项…'}
                      value={customPrompt}
                      onChange={(e) => setCustomPrompt(e.target.value)}
                    />
                  </div>
                </CardContent>
              </Card>

              {selected.diagnosis && <DiagnosisCard d={selected.diagnosis} />}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
