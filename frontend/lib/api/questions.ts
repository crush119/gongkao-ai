import type {
  Question,
  QuestionCreateRequest,
  QuestionListParams,
} from "../types";
import { LLM_TIMEOUT_MS, request } from "./client";

export const questionsApi = {
  listQuestions(params?: QuestionListParams): Promise<Question[]> {
    const query = new URLSearchParams();
    if (params?.module) query.set("module", params.module);
    if (params?.only_wrong) query.set("only_wrong", "true");
    if (params?.limit != null) query.set("limit", String(params.limit));
    if (params?.offset != null) query.set("offset", String(params.offset));
    const qs = query.toString();
    return request<Question[]>(`/api/questions${qs ? `?${qs}` : ""}`, {
      signal: params?.signal,
    });
  },

  getQuestion(id: number, signal?: AbortSignal): Promise<Question> {
    return request<Question>(`/api/questions/${id}`, { signal });
  },

  createQuestion(
    payload: QuestionCreateRequest,
    autoDiagnose = false
  ): Promise<Question> {
    return request<Question>(
      `/api/questions?auto_diagnose=${autoDiagnose}`,
      {
        method: "POST",
        body: JSON.stringify(payload),
        timeoutMs: autoDiagnose ? LLM_TIMEOUT_MS : undefined,
      }
    );
  },

  createFromText(text: string, autoDiagnose = false): Promise<Question> {
    return request<Question>("/api/questions/text", {
      method: "POST",
      body: JSON.stringify({ text, auto_diagnose: autoDiagnose }),
      timeoutMs: autoDiagnose ? LLM_TIMEOUT_MS : undefined,
    });
  },

  deleteQuestion(id: number): Promise<{ deleted: number }> {
    return request<{ deleted: number }>(`/api/questions/${id}`, {
      method: "DELETE",
    });
  },

  countWrongByModule(module: string): Promise<{ count: number }> {
    return request<{ count: number }>(
      `/api/questions/by-module/${encodeURIComponent(module)}`
    );
  },

  deleteByModule(
    module: string,
    expectedCount: number
  ): Promise<{ ok: boolean; deleted: number }> {
    return request<{ ok: boolean; deleted: number }>(
      `/api/questions/by-module/${encodeURIComponent(module)}?expected_count=${expectedCount}`,
      { method: "DELETE" }
    );
  },
};
