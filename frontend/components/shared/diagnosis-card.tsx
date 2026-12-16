import { BookOpenCheck } from "lucide-react";

export interface DiagnosisLike {
  module?: string | null;
  knowledge_point?: string | null;
  error_reason?: string | null;
  correct_reasoning?: string | null;
  core_concept?: string | null;
  shortcut_skills?: string | null;
  action_advice?: string | null;
  model_used?: string | null;
  rag_hits?: number;
}

const fields = [
  ["error_reason", "错因分析"],
  ["correct_reasoning", "正确解题思路"],
  ["core_concept", "核心原理"],
  ["shortcut_skills", "技巧与易错点"],
  ["action_advice", "下一步建议"],
] as const;

export function DiagnosisCard({ d }: { d: DiagnosisLike }) {
  const available = fields.filter(([key]) => d[key]?.trim());
  return (
    <article className="min-w-0 space-y-5 [overflow-wrap:anywhere]">
      <header className="space-y-2 border-b pb-4">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <BookOpenCheck className="h-5 w-5 text-primary" aria-hidden="true" />
          AI 诊断报告
        </h2>
        {(d.module || d.knowledge_point) && (
          <p className="text-sm leading-6 text-muted-foreground">
            {[d.module, d.knowledge_point].filter(Boolean).join(" / ")}
          </p>
        )}
      </header>
      {available.length === 0 && (
        <p className="text-sm text-muted-foreground">暂无有效诊断内容，请重新诊断。</p>
      )}
      {available.map(([key, title]) => (
        <section key={key}>
          <h3 className="mb-1.5 text-[15px] font-semibold">{title}</h3>
          <p className="max-w-[42em] whitespace-pre-wrap text-[15px] leading-7">{d[key]}</p>
        </section>
      ))}
      {(d.model_used || d.rag_hits != null) && (
        <footer className="flex flex-wrap gap-x-4 gap-y-1 border-t pt-3 text-[13px] leading-6 text-muted-foreground">
          {d.model_used && <span translate="no">{d.model_used}</span>}
          {d.rag_hits != null && (
            <span className="tabular-nums">知识库命中 {d.rag_hits.toLocaleString("zh-CN")} 条</span>
          )}
        </footer>
      )}
    </article>
  );
}
