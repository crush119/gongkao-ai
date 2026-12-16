"use client";

import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "@/lib/api";
import { queryKeys } from "@/lib/query/keys";

export const PAGE_SIZE = 50;

export function useMistakesQuery(filters: {
  module: string;
  onlyWrong: boolean;
  page: number;
}) {
  const query = useQuery({
    queryKey: queryKeys.questions.list(filters),
    queryFn: ({ signal }) =>
      api.listQuestions({
        module: filters.module || undefined,
        only_wrong: filters.onlyWrong,
        offset: (filters.page - 1) * PAGE_SIZE,
        // 多取一条以准确判断是否还有下一页，避免末页满页时出现空下一页
        limit: PAGE_SIZE + 1,
        signal,
      }),
  });

  const items = useMemo(
    () => query.data?.slice(0, PAGE_SIZE) ?? [],
    [query.data]
  );

  return {
    ...query,
    items,
    hasNext: (query.data?.length ?? 0) > PAGE_SIZE,
  };
}

export function useDiagnoseQuestionMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: { question_id: number; custom_prompt?: string }) =>
      api.diagnose(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.questions.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
    },
  });
}

export function useDeleteQuestionMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.deleteQuestion(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.questions.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
    },
  });
}

export function useClearModuleMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      module,
      expectedCount,
    }: {
      module: string;
      expectedCount: number;
    }) => api.deleteByModule(module, expectedCount),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.questions.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
    },
  });
}
