// 后端 API 客户端封装。
// 基址通过 NEXT_PUBLIC_API_BASE 配置，默认指向本地 FastAPI。

import type {
  AppSettings,
  BatchDiagnoseResponse,
  DashboardData,
  DiagnoseResponse,
  ModelConfig,
  ModelsResult,
  ModuleDiagnoseResponse,
  MultiModelDiagnoseResponse,
  Question,
  RadarData,
  SettingsTestResult,
  WeaknessSummary,
} from "./types";

const API_BASE =
  process.env.NEXT_PUBLIC_API_BASE || "http://localhost:8001";

async function request<T>(
  path: string,
  init?: RequestInit
): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers || {}),
    },
    // 面向本地私有部署，不做缓存
    cache: "no-store",
  });

  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = await res.json();
      detail = body.detail || detail;
    } catch {
      // 忽略解析失败
    }
    throw new Error(`API ${res.status}: ${detail}`);
  }

  // 部分接口（如 delete）可能返回空
  const text = await res.text();
  return text ? (JSON.parse(text) as T) : (undefined as T);
}

export const api = {
  // ---------- 错题 ----------
  listQuestions(params?: {
    module?: string;
    only_wrong?: boolean;
    limit?: number;
    offset?: number;
  }): Promise<Question[]> {
    const q = new URLSearchParams();
    if (params?.module) q.set("module", params.module);
    if (params?.only_wrong) q.set("only_wrong", "true");
    if (params?.limit) q.set("limit", String(params.limit));
    if (params?.offset) q.set("offset", String(params.offset));
    const qs = q.toString();
    return request<Question[]>(`/api/questions${qs ? `?${qs}` : ""}`);
  },

  getQuestion(id: number): Promise<Question> {
    return request<Question>(`/api/questions/${id}`);
  },

  createQuestion(
    payload: Record<string, unknown>,
    autoDiagnose = true
  ): Promise<Question> {
    return request<Question>(
      `/api/questions?auto_diagnose=${autoDiagnose}`,
      { method: "POST", body: JSON.stringify(payload) }
    );
  },

  createFromText(
    text: string,
    autoDiagnose = true
  ): Promise<Question> {
    return request<Question>(`/api/questions/text`, {
      method: "POST",
      body: JSON.stringify({ text, auto_diagnose: autoDiagnose }),
    });
  },

  deleteQuestion(id: number): Promise<{ deleted: number }> {
    return request<{ deleted: number }>(`/api/questions/${id}`, {
      method: "DELETE",
    });
  },

  deleteByModule(module: string): Promise<{ ok: boolean; deleted: number }> {
    return request<{ ok: boolean; deleted: number }>(
      `/api/questions/by-module/${encodeURIComponent(module)}`,
      { method: "DELETE" }
    );
  },

  // ---------- Agent ----------
  diagnose(payload: Record<string, unknown>): Promise<DiagnoseResponse> {
    return request<DiagnoseResponse>(`/api/agent/diagnose`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  moduleDiagnose(payload: {
    module: string;
    custom_prompt?: string;
  }): Promise<ModuleDiagnoseResponse> {
    return request<ModuleDiagnoseResponse>(`/api/agent/module-diagnose`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  batchDiagnose(payload: {
    module: string;
    custom_prompt?: string;
  }): Promise<BatchDiagnoseResponse> {
    return request<BatchDiagnoseResponse>(`/api/agent/batch-diagnose`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  // ---------- 分析 ----------
  dashboard(): Promise<DashboardData> {
    return request<DashboardData>(`/api/analytics/dashboard`);
  },

  weakness(): Promise<WeaknessSummary> {
    return request<WeaknessSummary>(`/api/analytics/weakness`);
  },

  radar(): Promise<RadarData> {
    return request<RadarData>(`/api/analytics/radar`);
  },

  // ---------- 设置 ----------
  getSettings(): Promise<AppSettings> {
    return request<AppSettings>(`/api/settings`);
  },

  updateSettings(payload: {
    base_url?: string;
    api_key?: string;
    model_name?: string;
  }): Promise<AppSettings> {
    return request<AppSettings>(`/api/settings`, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
  },

  testSettings(): Promise<SettingsTestResult> {
    return request<SettingsTestResult>(`/api/settings/test`, {
      method: "POST",
    });
  },

  listModels(): Promise<ModelsResult> {
    return request<ModelsResult>(`/api/settings/models`, {
      method: "POST",
    });
  },

  // ---------- 多模型配置 ----------
  listModelConfigs(): Promise<ModelConfig[]> {
    return request<ModelConfig[]>(`/api/settings/model-configs`);
  },

  createModelConfig(payload: {
    name: string;
    base_url: string;
    api_key: string;
    model_name: string;
    is_judge?: boolean;
  }): Promise<ModelConfig> {
    return request<ModelConfig>(`/api/settings/model-configs`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  updateModelConfig(
    id: number,
    payload: {
      name?: string;
      base_url?: string;
      api_key?: string;
      model_name?: string;
      is_judge?: boolean;
      enabled?: boolean;
      sort_order?: number;
    }
  ): Promise<ModelConfig> {
    return request<ModelConfig>(`/api/settings/model-configs/${id}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
  },

  deleteModelConfig(id: number): Promise<void> {
    return request<void>(`/api/settings/model-configs/${id}`, {
      method: "DELETE",
    });
  },

  testModelConfig(id: number): Promise<SettingsTestResult> {
    return request<SettingsTestResult>(
      `/api/settings/model-configs/${id}/test`,
      { method: "POST" }
    );
  },

  // ---------- 多模型诊断 ----------
  multiModelDiagnose(payload: {
    module: string;
    custom_prompt?: string;
  }): Promise<MultiModelDiagnoseResponse> {
    return request<MultiModelDiagnoseResponse>(
      `/api/agent/multi-model-diagnose`,
      { method: "POST", body: JSON.stringify(payload) }
    );
  },
};

export { API_BASE };
