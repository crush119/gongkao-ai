import { beforeEach, describe, expect, it } from "vitest";

import {
  createDiagnosisRecord,
  createLocalStorageHistoryRepository,
  MAX_HISTORY_ITEMS,
} from "@/features/diagnosis/history-repository";
import type {
  ModuleDiagnoseResponse,
  MultiModelDiagnoseResponse,
} from "@/lib/types";

const singleResponse: ModuleDiagnoseResponse = {
  module: "资料分析",
  total_wrong: 5,
  knowledge_gaps: ["基期比重"],
  error_patterns: ["找错年份"],
  improvement_plan: ["每日10题"],
  weekly_schedule: ["第1天：基期专项"],
  summary: "整体偏慢",
  model_used: "gpt-4o",
};

const multiResponse: MultiModelDiagnoseResponse = {
  ...singleResponse,
  is_multi_model: true,
  models_used: ["DeepSeek", "Claude"],
  judge_model: "Claude",
  individual_results: [],
};

describe("diagnosis history repository", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("creates records for both single-model and multi-model results", () => {
    const single = createDiagnosisRecord(
      { module: "资料分析", custom_prompt: "重视速算" },
      singleResponse
    );
    expect(single.isMultiModel).toBe(false);
    expect(single.multiModelData).toBeUndefined();
    expect(single.customPrompt).toBe("重视速算");

    const multi = createDiagnosisRecord({ module: "资料分析" }, multiResponse);
    expect(multi.isMultiModel).toBe(true);
    expect(multi.multiModelData?.judge_model).toBe("Claude");
    expect(multi.data.summary).toBe("整体偏慢");
  });

  it("persists, truncates, recovers from invalid JSON, and clears cleanly", () => {
    const repo = createLocalStorageHistoryRepository("test_diag_history");

    window.localStorage.setItem("test_diag_history", "{bad json");
    expect(repo.load()).toEqual([]);

    const many = Array.from({ length: MAX_HISTORY_ITEMS + 5 }, (_, idx) => ({
      ...createDiagnosisRecord({ module: "数量关系" }, singleResponse),
      id: `rec-${idx}`,
    }));
    repo.save(many);
    expect(repo.load()).toHaveLength(MAX_HISTORY_ITEMS);

    repo.clear();
    expect(repo.load()).toEqual([]);
  });
});
