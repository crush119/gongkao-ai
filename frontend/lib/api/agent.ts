import type {
  BatchDiagnoseResponse,
  DiagnoseRequest,
  DiagnoseResponse,
  ModuleDiagnoseRequest,
  ModuleDiagnoseResponse,
  MultiModelDiagnoseResponse,
} from "../types";
import { LLM_TIMEOUT_MS, request } from "./client";

export const agentApi = {
  diagnose(
    payload: DiagnoseRequest,
    signal?: AbortSignal
  ): Promise<DiagnoseResponse> {
    return request<DiagnoseResponse>("/api/agent/diagnose", {
      method: "POST",
      body: JSON.stringify(payload),
      timeoutMs: LLM_TIMEOUT_MS,
      signal,
    });
  },

  moduleDiagnose(
    payload: ModuleDiagnoseRequest,
    signal?: AbortSignal
  ): Promise<ModuleDiagnoseResponse> {
    return request<ModuleDiagnoseResponse>("/api/agent/module-diagnose", {
      method: "POST",
      body: JSON.stringify(payload),
      timeoutMs: LLM_TIMEOUT_MS,
      signal,
    });
  },

  multiModelDiagnose(
    payload: ModuleDiagnoseRequest,
    signal?: AbortSignal
  ): Promise<MultiModelDiagnoseResponse> {
    return request<MultiModelDiagnoseResponse>(
      "/api/agent/multi-model-diagnose",
      {
        method: "POST",
        body: JSON.stringify(payload),
        timeoutMs: LLM_TIMEOUT_MS,
        signal,
      }
    );
  },

  batchDiagnose(
    payload: ModuleDiagnoseRequest,
    signal?: AbortSignal
  ): Promise<BatchDiagnoseResponse> {
    return request<BatchDiagnoseResponse>("/api/agent/batch-diagnose", {
      method: "POST",
      body: JSON.stringify(payload),
      timeoutMs: LLM_TIMEOUT_MS * 2,
      signal,
    });
  },
};
