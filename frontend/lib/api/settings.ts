import type {
  AppSettings,
  ModelConfig,
  ModelConfigCreateRequest,
  ModelConfigUpdateRequest,
  ModelsResult,
  SettingsTestResult,
  SettingsUpdateRequest,
} from "../types";
import { request } from "./client";

const PROBE_TIMEOUT_MS = 60_000;
const MODELS_TIMEOUT_MS = 30_000;

export const settingsApi = {
  getSettings(signal?: AbortSignal): Promise<AppSettings> {
    return request<AppSettings>("/api/settings", { signal });
  },

  updateSettings(payload: SettingsUpdateRequest): Promise<AppSettings> {
    return request<AppSettings>("/api/settings", {
      method: "PUT",
      body: JSON.stringify(payload),
    });
  },

  testSettings(): Promise<SettingsTestResult> {
    return request<SettingsTestResult>("/api/settings/test", {
      method: "POST",
      timeoutMs: PROBE_TIMEOUT_MS,
    });
  },

  listModels(): Promise<ModelsResult> {
    return request<ModelsResult>("/api/settings/models", {
      method: "POST",
      timeoutMs: MODELS_TIMEOUT_MS,
    });
  },

  listModelConfigs(signal?: AbortSignal): Promise<ModelConfig[]> {
    return request<ModelConfig[]>("/api/settings/model-configs", { signal });
  },

  createModelConfig(payload: ModelConfigCreateRequest): Promise<ModelConfig> {
    return request<ModelConfig>("/api/settings/model-configs", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  updateModelConfig(
    id: number,
    payload: ModelConfigUpdateRequest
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
      {
        method: "POST",
        timeoutMs: PROBE_TIMEOUT_MS,
      }
    );
  },
};
