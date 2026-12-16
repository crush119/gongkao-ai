"use client";

import { useCallback, useEffect, useState } from "react";

import {
  defaultHistoryRepository,
  MAX_HISTORY_ITEMS,
  type DiagnosisHistoryRepository,
  type DiagnosisRecord,
} from "./history-repository";

export function useDiagnosisHistory(
  repository: DiagnosisHistoryRepository = defaultHistoryRepository
) {
  const [history, setHistory] = useState<DiagnosisRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    const saved = repository.load();
    setHistory(saved);
    setSelectedId(saved[0]?.id ?? null);
    setHydrated(true);
  }, [repository]);

  const addRecord = useCallback(
    (record: DiagnosisRecord) => {
      setHistory((prev) => {
        const next = [record, ...prev].slice(0, MAX_HISTORY_ITEMS);
        repository.save(next);
        return next;
      });
      setSelectedId(record.id);
    },
    [repository]
  );

  const deleteRecord = useCallback(
    (id: string) => {
      setHistory((prev) => {
        const next = prev.filter((item) => item.id !== id);
        repository.save(next);
        setSelectedId((cur) => (cur === id ? next[0]?.id ?? null : cur));
        return next;
      });
    },
    [repository]
  );

  const clearHistory = useCallback(() => {
    setHistory([]);
    setSelectedId(null);
    repository.clear();
  }, [repository]);

  return {
    history,
    selectedId,
    hydrated,
    setSelectedId,
    addRecord,
    deleteRecord,
    clearHistory,
  };
}
