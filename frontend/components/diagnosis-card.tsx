// 展示 AI 诊断结果的卡片，mistakes 详情与 upload 诊断结果共用。
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

export interface DiagnosisLike {
  module?: string | null;
  knowledge_point?: string | null;
  error_reason?: string | null;
  correct_reasoning?: string | null;
  core_concept?: string | null;
  shortcut_skills?: string | null;
  action_advice?: string | null;
  model_used?: string | null;
}

function Field({ label, value }: { label: string; value?: string | null }) {
  if (!value) return null;
  return (
    <div>
      <div className="mb-1 text-xs font-medium text-muted-foreground">
        {label}
      </div>
      <p className="whitespace-pre-wrap text-sm leading-relaxed">{value}</p>
    </div>
  );
}

export function DiagnosisCard({ d }: { d: DiagnosisLike }) {
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center gap-2">
          <CardTitle className="text-base">AI 诊断报告</CardTitle>
          {d.module && <Badge>{d.module}</Badge>}
          {d.knowledge_point && (
            <Badge variant="secondary">{d.knowledge_point}</Badge>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <Field label="错因分析" value={d.error_reason} />
        <Field label="正确解题思路" value={d.correct_reasoning} />
        <Field label="核心原理" value={d.core_concept} />
        <Field label="秒杀技巧 / 避坑" value={d.shortcut_skills} />
        <Field label="下一步建议" value={d.action_advice} />
        {d.model_used && (
          <div className="pt-2 text-[10px] text-muted-foreground">
            模型：{d.model_used}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
