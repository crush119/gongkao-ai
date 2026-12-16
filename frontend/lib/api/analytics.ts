import type { DashboardData, RadarData, WeaknessSummary } from "../types";
import { LLM_TIMEOUT_MS, request } from "./client";

export const analyticsApi = {
  dashboard(signal?: AbortSignal): Promise<DashboardData> {
    return request<DashboardData>("/api/analytics/dashboard", { signal });
  },

  radar(minQuestions = 1, signal?: AbortSignal): Promise<RadarData> {
    const query =
      minQuestions > 1 ? `?min_questions=${encodeURIComponent(minQuestions)}` : "";
    return request<RadarData>(`/api/analytics/radar${query}`, { signal });
  },

  weakness(signal?: AbortSignal): Promise<WeaknessSummary> {
    return request<WeaknessSummary>("/api/analytics/weakness", {
      timeoutMs: LLM_TIMEOUT_MS,
      signal,
    });
  },
};
