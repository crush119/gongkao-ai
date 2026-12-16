import { describe, expect, it } from "vitest";

import {
  filterQuestionsLocal,
  groupQuestions,
  hasValidDiagnosis,
  parseOptions,
  subTypeOf,
} from "@/features/mistakes/question-utils";
import type { Question } from "@/lib/types";

function makeQuestion(overrides: Partial<Question> = {}): Question {
  return {
    id: 1,
    content: "示例题干",
    source: "manual",
    is_correct: false,
    created_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

describe("parseOptions", () => {
  it("parses object JSON and array JSON", () => {
    expect(parseOptions('{"A":"甲","B":"乙"}')).toEqual({ A: "甲", B: "乙" });
    expect(parseOptions('["甲","乙"]')).toEqual({ A: "甲", B: "乙" });
    expect(parseOptions("invalid json")).toBeNull();
    expect(parseOptions(null)).toBeNull();
  });
});

describe("subTypeOf & hasValidDiagnosis", () => {
  it("extracts first segment of knowledge_tag", () => {
    expect(
      subTypeOf(makeQuestion({ knowledge_tag: "逻辑填空、词的辨析-搭配对象" }))
    ).toBe("逻辑填空");
    expect(subTypeOf(makeQuestion({ knowledge_tag: "" }))).toBe("未分类");
  });

  it("treats legacy empty diagnosis rows as undiagnosed", () => {
    const emptyDiag = makeQuestion({
      diagnosis: {
        id: 10,
        error_reason: "   ",
        created_at: "2026-01-01T00:00:00Z",
      },
    });
    expect(hasValidDiagnosis(emptyDiag)).toBe(false);

    const validDiag = makeQuestion({
      diagnosis: {
        id: 11,
        error_reason: "概念混淆",
        created_at: "2026-01-01T00:00:00Z",
      },
    });
    expect(hasValidDiagnosis(validDiag)).toBe(true);
  });
});

describe("filterQuestionsLocal & groupQuestions", () => {
  const items: Question[] = [
    makeQuestion({
      id: 1,
      module: "数量关系",
      knowledge_tag: "工程问题、效率赋值",
      content: "甲乙合作修路需要几天",
      diagnosis: {
        id: 1,
        error_reason: "漏算效率",
        created_at: "2026-01-01T00:00:00Z",
      },
    }),
    makeQuestion({
      id: 2,
      module: "数量关系",
      knowledge_tag: "工程问题",
      content: "丙丁合作挖渠",
    }),
    makeQuestion({
      id: 3,
      module: null,
      knowledge_tag: null,
      content: "未归类题目",
    }),
  ];

  it("filters by diagnosis status and keyword", () => {
    expect(
      filterQuestionsLocal(items, { keyword: "", diagnosisStatus: "diagnosed" })
    ).toHaveLength(1);
    expect(
      filterQuestionsLocal(items, { keyword: "", diagnosisStatus: "undiagnosed" })
    ).toHaveLength(2);
    expect(
      filterQuestionsLocal(items, { keyword: "挖渠", diagnosisStatus: "all" })
    ).toHaveLength(1);
  });

  it("groups into module -> subtype hierarchy", () => {
    const groups = groupQuestions(items);
    expect(groups).toHaveLength(2);
    expect(groups[0]).toMatchObject({ module: "数量关系", count: 2 });
    expect(groups[0].subtypes[0]).toMatchObject({ name: "工程问题" });
    expect(groups[0].subtypes[0].questions).toHaveLength(2);
    expect(groups[1]).toMatchObject({ module: "未分类", count: 1 });
  });
});
