import { UNCLASSIFIED_MODULE, type Question } from "@/lib/types";

export type DiagnosisStatusFilter = "all" | "diagnosed" | "undiagnosed";

export interface QuestionSubTypeGroup {
  name: string;
  questions: Question[];
}

export interface QuestionModuleGroup {
  module: string;
  count: number;
  subtypes: QuestionSubTypeGroup[];
}

const OPTION_LABELS = ["A", "B", "C", "D", "E", "F", "G"];

/** 解析 options JSON 字符串，兼容对象与数组两种结构。 */
export function parseOptions(
  raw?: string | null
): Record<string, string> | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const mapped: Record<string, string> = {};
      parsed.forEach((item, idx) => {
        if (item != null && String(item).trim()) {
          mapped[OPTION_LABELS[idx] ?? String(idx + 1)] = String(item);
        }
      });
      return Object.keys(mapped).length > 0 ? mapped : null;
    }
    if (parsed && typeof parsed === "object") {
      const entries = Object.entries(parsed as Record<string, unknown>).filter(
        ([, val]) => val != null
      );
      if (entries.length === 0) return null;
      return Object.fromEntries(entries.map(([k, v]) => [k, String(v)]));
    }
    return null;
  } catch {
    return null;
  }
}

/** knowledge_tag 形如 "逻辑填空、词的辨析-搭配对象"，取第一段作为细分题型。 */
export function subTypeOf(question: Question): string {
  const tag = (question.knowledge_tag || "").split(/[、,，]/)[0]?.trim();
  return tag || UNCLASSIFIED_MODULE;
}

/** 兼容旧版空诊断记录：至少存在一个非空分析字段才视为已诊断。 */
export function hasValidDiagnosis(question: Question): boolean {
  const d = question.diagnosis;
  if (!d) return false;
  return Boolean(
    d.knowledge_point?.trim() ||
      d.error_reason?.trim() ||
      d.correct_reasoning?.trim() ||
      d.core_concept?.trim() ||
      d.shortcut_skills?.trim() ||
      d.action_advice?.trim()
  );
}

/** 对当前页结果执行本地诊断状态与关键词筛选。 */
export function filterQuestionsLocal(
  items: Question[],
  options: { keyword: string; diagnosisStatus: DiagnosisStatusFilter }
): Question[] {
  const kw = options.keyword.trim().toLowerCase();
  return items.filter((q) => {
    if (options.diagnosisStatus === "diagnosed" && !hasValidDiagnosis(q)) {
      return false;
    }
    if (options.diagnosisStatus === "undiagnosed" && hasValidDiagnosis(q)) {
      return false;
    }
    if (!kw) return true;
    const haystack = [
      q.content,
      q.knowledge_tag,
      q.module,
      q.error_type,
      q.explanation,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return haystack.includes(kw);
  });
}

/** 两级分组：模块 → 细分题型 → 题目列表。 */
export function groupQuestions(items: Question[]): QuestionModuleGroup[] {
  const moduleMap = new Map<string, Map<string, Question[]>>();

  for (const q of items) {
    const mod = q.module?.trim() || UNCLASSIFIED_MODULE;
    const sub = subTypeOf(q);
    let subMap = moduleMap.get(mod);
    if (!subMap) {
      subMap = new Map<string, Question[]>();
      moduleMap.set(mod, subMap);
    }
    const list = subMap.get(sub) ?? [];
    list.push(q);
    subMap.set(sub, list);
  }

  return Array.from(moduleMap.entries()).map(([mod, subMap]) => {
    const subtypes = Array.from(subMap.entries()).map(([name, questions]) => ({
      name,
      questions,
    }));
    const count = subtypes.reduce((sum, s) => sum + s.questions.length, 0);
    return { module: mod, count, subtypes };
  });
}
