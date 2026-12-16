"use client";

import { ChevronLeft, ChevronRight, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { FILTER_MODULES } from "@/lib/types";
import type { DiagnosisStatusFilter } from "./question-utils";

export interface FilterBarProps {
  moduleFilter: string;
  onlyWrong: boolean;
  diagnosisStatus: DiagnosisStatusFilter;
  keyword: string;
  page: number;
  hasNext: boolean;
  loading: boolean;
  disabled: boolean;
  onModuleChange: (module: string) => void;
  onOnlyWrongChange: (onlyWrong: boolean) => void;
  onDiagnosisStatusChange: (status: DiagnosisStatusFilter) => void;
  onKeywordChange: (keyword: string) => void;
  onPageChange: (page: number) => void;
}

export function FilterBar({
  moduleFilter,
  onlyWrong,
  diagnosisStatus,
  keyword,
  page,
  hasNext,
  loading,
  disabled,
  onModuleChange,
  onOnlyWrongChange,
  onDiagnosisStatusChange,
  onKeywordChange,
  onPageChange,
}: FilterBarProps) {
  return (
    <div className="flex flex-col gap-2 border-b pb-4 min-[1200px]:flex-row min-[1200px]:items-center min-[1200px]:gap-5">
      <div className="grid min-w-0 flex-1 grid-cols-2 gap-2 sm:grid-cols-[minmax(12rem,1fr)_9rem_9rem]">
        <div className="relative col-span-2 min-w-0 sm:col-span-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            type="search"
            name="q"
            aria-label="在当前页搜索题干、知识点或错因"
            autoComplete="off"
            value={keyword}
            disabled={disabled}
            onChange={(e) => onKeywordChange(e.target.value)}
            placeholder="搜索本页题干、知识点或错因…"
            className="pl-9"
          />
        </div>
        <Select
          name="module"
          aria-label="按模块筛选"
          autoComplete="off"
          value={moduleFilter}
          disabled={disabled}
          onChange={(e) => onModuleChange(e.target.value)}
        >
          <option value="">全部模块</option>
          {FILTER_MODULES.map((m) => (
            <option key={m} value={m}>{m}</option>
          ))}
        </Select>
        <Select
          name="diagnosis"
          aria-label="按本页诊断状态筛选"
          autoComplete="off"
          value={diagnosisStatus}
          disabled={disabled}
          onChange={(e) =>
            onDiagnosisStatusChange(e.target.value as DiagnosisStatusFilter)
          }
        >
          <option value="all">全部状态</option>
          <option value="undiagnosed">本页未诊断</option>
          <option value="diagnosed">本页已诊断</option>
        </Select>
      </div>

      <div className="flex shrink-0 items-center justify-between gap-3 sm:gap-6">
        <label className="flex min-h-11 cursor-pointer select-none items-center gap-2 text-sm">
          <input
            type="checkbox"
            name="only_wrong"
            checked={onlyWrong}
            disabled={disabled}
            onChange={(e) => onOnlyWrongChange(e.target.checked)}
            className="h-4 w-4"
          />
          仅看错题
        </label>
        <nav aria-label="题目分页" className="flex items-center gap-1">
          <Button
            type="button"
            size="icon"
            variant="ghost"
            title="上一页"
            aria-label="上一页"
            disabled={page === 1 || loading || disabled}
            onClick={() => onPageChange(page - 1)}
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </Button>
          <span className="text-[13px] tabular-nums text-muted-foreground">
            第 {page} 页
          </span>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label="下一页"
            title="下一页"
            disabled={!hasNext || loading || disabled}
            onClick={() => onPageChange(page + 1)}
          >
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </Button>
        </nav>
      </div>
    </div>
  );
}
