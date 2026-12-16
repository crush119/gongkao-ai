import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { ErrorBanner } from "@/components/shared/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { queryKeys } from "@/lib/query/keys";
import { parseRichText } from "@/lib/security/rich-text-parser";

const dateLabel = new Intl.DateTimeFormat("zh-CN", { month: "short", day: "numeric", timeZone: "Asia/Shanghai" });

export function RecentMistakes({ count }: { count: number }) {
  const { data, error, isLoading, refetch } = useQuery({
    queryKey: queryKeys.questions.recent,
    queryFn: ({ signal }) => api.listQuestions({ only_wrong: true, limit: 3, signal }),
    enabled: count > 0,
  });

  return (
    <section className="page-rule mt-6 pt-4 sm:mt-9 sm:pt-5">
      <div className="flex items-center justify-between">
        <h2 className="chapter">最近错题</h2>
        <Link href="/mistakes" className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-primary hover:underline">
          错题本 {count.toLocaleString("zh-CN")} 道<ChevronRight size={16} aria-hidden="true" />
        </Link>
      </div>
      {count === 0 ? <p className="mt-2 text-sm text-muted-foreground">错题本里还没有题目。</p> : (
        <>
          {isLoading && <Skeleton className="h-20" />}
          {error && <ErrorBanner message={error.message} onRetry={() => refetch()} />}
          <ul className="divide-y">
            {data?.slice(0, 3).map(q => {
              const date = new Date(q.created_at);
              const preview = parseRichText(q.content).map(s => s.type === "image" ? "［配图］" : s.value).join("").trim();
              return (
                <li key={q.id}>
                  <Link href={{ pathname: "/mistakes", query: { question: q.id } }}
                    className="group grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 py-3.5 text-sm transition-colors hover:text-primary sm:grid-cols-[9rem_6rem_minmax(0,1fr)_auto]">
                    <span className="truncate font-medium text-primary">{q.knowledge_tag || q.module || "未分类"}</span>
                    <time dateTime={q.created_at} className="text-right text-[13px] text-muted-foreground sm:text-left">
                      {Number.isNaN(date.valueOf()) ? "" : dateLabel.format(date)}
                    </time>
                    <span className="col-span-2 truncate text-[15px] leading-7 group-hover:underline sm:col-span-1">{preview || `题目 #${q.id}`}</span>
                    <ChevronRight className="hidden text-muted-foreground sm:block" size={16} aria-hidden="true" />
                  </Link>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
