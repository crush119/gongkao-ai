// 与后端 API 契约对应的 TypeScript 类型定义。

export const MODULES = [
  "言语理解",
  "数量关系",
  "判断推理",
  "资料分析",
  "常识判断",
  "申论",
] as const;

export type Module = (typeof MODULES)[number];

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

export interface ModuleStat {
  module: string;
  total: number;
  wrong: number;
  wrong_rate: number;
  avg_time: number;
}

export interface TrendPoint {
  day: string;
  questions_done: number;
  wrong_count: number;
  wrong_rate: number;
}

export interface DashboardData {
  today_done: number;
  today_wrong: number;
  today_wrong_rate: number;
  total_questions: number;
  total_wrong: number;
  weakest_points: string[];
  module_stats: ModuleStat[];
  trend: TrendPoint[];
}

export interface WeaknessSummary {
  weakest_modules: string[];
  summary: string;
  weekly_plan: string[];
}

export interface AppSettings {
  base_url: string;
  model_name: string;
  key_configured: boolean;
  key_masked: string;
  source: string;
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

// ---------- Module Diagnose (模块综合诊断) ----------
export interface ModuleDiagnoseResponse {
  module: string;
  total_wrong: number;
  knowledge_gaps: string[];
  error_patterns: string[];
  improvement_plan: string[];
  weekly_schedule: string[];
  summary: string;
  model_used?: string | null;
}

export interface BatchDiagnoseResponse {
  total: number;
  diagnosed: number;
  failed: number;
}

// ---------- Multi-Model Config ----------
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

// ---------- Multi-Model Diagnose ----------
export interface IndividualModelResult {
  model_name: string;
  config_name: string;
  knowledge_gaps: string[];
  error_patterns: string[];
  improvement_plan: string[];
  weekly_schedule: string[];
  summary: string;
  error?: string | null;
}

export interface MultiModelDiagnoseResponse {
  module: string;
  total_wrong: number;
  knowledge_gaps: string[];
  error_patterns: string[];
  improvement_plan: string[];
  weekly_schedule: string[];
  summary: string;
  model_used?: string | null;
  is_multi_model: boolean;
  models_used: string[];
  judge_model?: string | null;
  individual_results: IndividualModelResult[];
}
