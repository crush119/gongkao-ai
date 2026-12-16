// 与后端 API 契约严格对应的 TypeScript 类型定义。

export const MODULES = [
  "言语理解",
  "数量关系",
  "判断推理",
  "资料分析",
  "常识判断",
  "申论",
] as const;

export type Module = (typeof MODULES)[number];

export const UNCLASSIFIED_MODULE = "未分类" as const;

export const FILTER_MODULES = [...MODULES, UNCLASSIFIED_MODULE] as const;

export type FilterModule = (typeof FILTER_MODULES)[number];

// ---------- Question & Diagnosis ----------

export interface Diagnosis {
  id: number;
  module?: string | null;
  knowledge_point?: string | null;
  error_reason?: string | null;
  correct_reasoning?: string | null;
  core_concept?: string | null;
  shortcut_skills?: string | null;
  action_advice?: string | null;
  model_used?: string | null;
  created_at: string;
}

export interface Question {
  id: number;
  content: string;
  options?: string | null;
  correct_answer?: string | null;
  user_answer?: string | null;
  explanation?: string | null;
  time_spent?: number | null;
  module?: string | null;
  knowledge_tag?: string | null;
  error_type?: string | null;
  source: string;
  is_correct: boolean;
  created_at: string;
  diagnosis?: Diagnosis | null;
}

export interface QuestionCreateRequest {
  content: string;
  options?: Record<string, string> | string[] | string | null;
  correct_answer?: string | null;
  user_answer?: string | null;
  explanation?: string | null;
  time_spent?: number | null;
  module?: string | null;
  source?: string;
}

export interface QuestionListParams {
  module?: string;
  only_wrong?: boolean;
  limit?: number;
  offset?: number;
  signal?: AbortSignal;
}

export interface DiagnoseRequest {
  question_id?: number;
  content?: string;
  options?: Record<string, string> | string[] | string | null;
  correct_answer?: string | null;
  user_answer?: string | null;
  explanation?: string | null;
  time_spent?: number | null;
  module?: string | null;
  use_rag?: boolean;
  custom_prompt?: string;
}

export interface DiagnoseResponse {
  module: string;
  knowledge_point: string;
  error_reason: string;
  correct_reasoning: string;
  core_concept: string;
  shortcut_skills: string;
  action_advice: string;
  rag_hits: number;
  model_used?: string | null;
  question_id?: number | null;
}

// ---------- Analytics ----------

export interface ModuleStat {
  module: string;
  total: number;
  wrong: number;
  wrong_rate: number;
  avg_time: number | null;
}

export interface TrendPoint {
  day: string;
  questions_done: number;
  wrong_count: number;
  wrong_rate: number | null;
}

export interface DashboardData {
  today_done: number;
  today_wrong: number;
  today_wrong_rate: number | null;
  total_questions: number;
  total_wrong: number;
  notebook_wrong: number;
  undated_attempts: number;
  weakest_points: string[];
  module_stats: ModuleStat[];
  trend: TrendPoint[];
}

export interface WeaknessSummary {
  weakest_modules: string[];
  summary: string;
  weekly_plan: string[];
}

export interface KeypointStat {
  name: string;
  question_count: number;
  correct_count: number;
  wrong_count: number;
  accuracy: number; // 0~1
  avg_time: number; // 秒
  module?: string | null;
}

export interface RadarData {
  keypoints: KeypointStat[];
  weakest: string[];
}

// ---------- Settings ----------

export interface AppSettings {
  base_url: string;
  model_name: string;
  key_configured: boolean;
  key_masked: string;
  source: string;
}

export interface SettingsUpdateRequest {
  base_url?: string;
  api_key?: string;
  model_name?: string;
}

export interface SettingsTestResult {
  ok: boolean;
  message: string;
  model_used?: string | null;
}

export interface ModelsResult {
  ok: boolean;
  models: string[];
  message: string;
}

// ---------- Module & Multi-Model Diagnose ----------

export interface ModuleDiagnoseRequest {
  module: string;
  custom_prompt?: string;
}

export interface DiagnosisAnalysis {
  knowledge_gaps: string[];
  error_patterns: string[];
  improvement_plan: string[];
  weekly_schedule: string[];
  summary: string;
}

export interface ModuleDiagnoseResponse extends DiagnosisAnalysis {
  module: string;
  total_wrong: number;
  model_used?: string | null;
}

export interface BatchDiagnoseResponse {
  total: number;
  diagnosed: number;
  failed: number;
}

export interface ModelConfig {
  id: number;
  name: string;
  base_url: string;
  model_name: string;
  is_judge: boolean;
  enabled: boolean;
  sort_order: number;
  key_configured: boolean;
  key_masked: string;
}

export interface ModelConfigCreateRequest {
  name: string;
  base_url: string;
  api_key: string;
  model_name: string;
  is_judge?: boolean;
}

export interface ModelConfigUpdateRequest {
  name?: string;
  base_url?: string;
  api_key?: string;
  model_name?: string;
  is_judge?: boolean;
  enabled?: boolean;
  sort_order?: number;
}

export interface IndividualModelResult extends DiagnosisAnalysis {
  model_name: string;
  config_name: string;
  error?: string | null;
}

export interface MultiModelDiagnoseResponse extends ModuleDiagnoseResponse {
  is_multi_model: boolean;
  models_used: string[];
  judge_model?: string | null;
  individual_results: IndividualModelResult[];
}
