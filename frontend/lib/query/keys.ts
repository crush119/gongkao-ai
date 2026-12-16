export const queryKeys = {
  dashboard: ["analytics", "dashboard"] as const,
  radar: (minQuestions = 1) => ["analytics", "radar", minQuestions] as const,
  questions: {
    all: ["questions"] as const,
    recent: ["questions", "recent"] as const,
    list: (filters: { module: string; onlyWrong: boolean; page: number }) =>
      ["questions", "list", filters] as const,
  },
  settings: {
    all: ["settings"] as const,
    primary: ["settings", "primary"] as const,
    modelConfigs: ["settings", "model-configs"] as const,
  },
};
