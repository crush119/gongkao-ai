"use client";

import { useState } from "react";

import { DiagnosisCard } from "@/components/diagnosis-card";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import type { Diagnosis, DiagnoseResponse } from "@/lib/types";

// 把即时诊断返回体适配成 DiagnosisCard 需要的形状
function toDiagnosis(r: DiagnoseResponse): Diagnosis {
  return {
    id: r.question_id ?? 0,
    module: r.module,
    knowledge_point: r.knowledge_point,
    error_reason: r.error_reason,
    core_concept: r.core_concept,
    shortcut_skills: r.shortcut_skills,
    action_advice: r.action_advice,
    model_used: r.model_used,
    created_at: new Date().toISOString(),
  };
}

const PLACEHOLDER = `直接粘贴整道错题，例如：

某工程队修一条公路，甲队单独修需要10天，乙队单独修需要15天……
A. 6天
B. 8天
C. 9天
D. 12天
正确答案：A
你的答案：B
解析：……`;

export default function UploadPage() {
  const [text, setText] = useState("");
  const [save, setSave] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Diagnosis | null>(null);
  const [savedId, setSavedId] = useState<number | null>(null);

  async function submit() {
    if (!text.trim()) return;
    setLoading(true);
    setError(null);
    setResult(null);
    setSavedId(null);
    try {
      if (save) {
        // 解析入库 + 自动诊断
        const q = await api.createFromText(text, true);
        setSavedId(q.id);
        if (q.diagnosis) {
          setResult(q.diagnosis);
        } else {
          const d = await api.diagnose({ question_id: q.id });
          setResult(toDiagnosis(d));
        }
      } else {
        // 仅即时诊断，不入库
        const d = await api.diagnose({ content: text });
        setResult(toDiagnosis(d));
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">录入 / 诊断</h1>
        <p className="text-sm text-muted-foreground">
          粘贴错题文本，AI 自动解析并生成结构化诊断
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">错题文本</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <Textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={PLACEHOLDER}
              className="min-h-[280px] font-mono text-sm"
            />
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-2 text-sm text-muted-foreground">
                <input
                  type="checkbox"
                  checked={save}
                  onChange={(e) => setSave(e.target.checked)}
                />
                存入错题本
              </label>
              <Button onClick={submit} disabled={loading || !text.trim()}>
                {loading ? "诊断中…" : "开始诊断"}
              </Button>
            </div>
            {error && (
              <div className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
                {error}
              </div>
            )}
          </CardContent>
        </Card>

        <div className="space-y-4">
          {savedId != null && (
            <div className="rounded-md border border-primary/40 bg-primary/10 p-3 text-sm">
              已存入错题本（#{savedId}）
            </div>
          )}
          {!result && !loading && (
            <Card>
              <CardContent className="py-10 text-center text-sm text-muted-foreground">
                诊断结果将显示在这里
              </CardContent>
            </Card>
          )}
          {loading && (
            <Card>
              <CardContent className="py-10 text-center text-sm text-muted-foreground">
                AI 正在分析这道题…
              </CardContent>
            </Card>
          )}
          {result && <DiagnosisCard d={result} />}
        </div>
      </div>
    </div>
  );
}
