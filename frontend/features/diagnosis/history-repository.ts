import type {
  ModuleDiagnoseRequest,
  ModuleDiagnoseResponse,
  MultiModelDiagnoseResponse,
} from "@/lib/types";

export const HISTORY_STORAGE_KEY = "diagnosis_history";
export const MAX_HISTORY_ITEMS = 50;

export interface DiagnosisRecord {
  id: string;
  module: string;
  timestamp: string;
  customPrompt: string;
  isMultiModel: boolean;
  data: ModuleDiagnoseResponse;
  multiModelData?: MultiModelDiagnoseResponse;
}

/**
 * 诊断历史仓储接口。
 * Phase F1 使用浏览器 localStorage 实现；Phase F2 后端提供报告持久化接口后，
 * 只需切换为 ApiDiagnosisHistoryRepository 即可，无需改动上层页面。
 */
export interface DiagnosisHistoryRepository {
  load(): DiagnosisRecord[];
  save(records: DiagnosisRecord[]): void;
  clear(): void;
}

export function createLocalStorageHistoryRepository(
  storageKey = HISTORY_STORAGE_KEY
): DiagnosisHistoryRepository {
  return {
    load(): DiagnosisRecord[] {
      if (typeof window === "undefined") return [];
      try {
        const raw = window.localStorage.getItem(storageKey);
        const parsed: unknown = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? (parsed as DiagnosisRecord[]) : [];
      } catch {
        return [];
      }
    },
    save(records: DiagnosisRecord[]): void {
      if (typeof window === "undefined") return;
      try {
        window.localStorage.setItem(
          storageKey,
          JSON.stringify(records.slice(0, MAX_HISTORY_ITEMS))
        );
      } catch {
        // 存储空间不足或禁用时忽略，不影响当前页面展示
      }
    },
    clear(): void {
      if (typeof window === "undefined") return;
      try {
        window.localStorage.removeItem(storageKey);
      } catch {
        // 忽略禁用存储场景
      }
    },
  };
}

export const defaultHistoryRepository = createLocalStorageHistoryRepository();

export function createDiagnosisRecord(
  { module, custom_prompt = "" }: ModuleDiagnoseRequest,
  result: ModuleDiagnoseResponse | MultiModelDiagnoseResponse
): DiagnosisRecord {
  const now = new Date();
  const suffix = Math.random().toString(36).slice(2, 7);
  const base = {
    id: `${now.getTime()}-${suffix}`,
    module,
    timestamp: now.toISOString(),
    customPrompt: custom_prompt,
  };

  if (!("is_multi_model" in result)) {
    return { ...base, isMultiModel: false, data: result };
  }

  const {
    is_multi_model: _isMulti,
    models_used: _modelsUsed,
    judge_model: _judgeModel,
    individual_results: _individual,
    ...summaryData
  } = result;

  return {
    ...base,
    isMultiModel: Boolean(result.is_multi_model),
    data: summaryData,
    multiModelData: result,
  };
}
