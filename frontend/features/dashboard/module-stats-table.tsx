import Link from "next/link";
import { ChevronRight, FileChartColumn } from "lucide-react";
import type { ModuleStat } from "@/lib/types";
import { cn, formatPercent, formatSeconds } from "@/lib/utils";

export function ModuleStatsTable({ stats, total, wrong }: { stats: ModuleStat[]; total: number; wrong: number }) {
  return (
    <section className="min-w-0">
      <h2 className="chapter">模块表现</h2>
      <p className="mt-2 text-sm text-muted-foreground lg:hidden">累计刷题 {total.toLocaleString("zh-CN")} 道，答错 {wrong.toLocaleString("zh-CN")} 道</p>
      {stats.length > 0 ? (
        <table className="mt-3 w-full text-right text-[13px] sm:text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="py-3 text-left font-medium">模块</th>
              <th scope="col" className="font-normal">错题 / 刷题</th>
              <th scope="col" className="font-normal">错题率</th>
              <th scope="col" className="font-normal">平均用时</th>
              <th scope="col" className="font-normal">诊断</th>
            </tr>
          </thead>
          <tbody>
            {stats.map((s) => (
              <tr key={s.module} className="border-t hover:bg-muted/60">
                <th scope="row" className="max-w-24 text-left font-medium">
                  <Link href={`/mistakes?module=${encodeURIComponent(s.module)}`}
                    aria-label={`查看${s.module}错题`}
                    className="inline-flex min-h-12 items-center hover:text-primary">
                    {s.module}<ChevronRight size={14} className="shrink-0 text-muted-foreground" aria-hidden="true" />
                  </Link>
                </th>
                <td>{s.wrong} / {s.total}</td>
                <td>
                  <div className="flex items-center justify-end gap-3">
                    <span aria-hidden="true" className="hidden h-1.5 w-20 rounded-full bg-muted xl:block">
                      <span className={cn("block h-full rounded-full", s.wrong_rate > .5 ? "bg-destructive" : "bg-primary")} style={{ width: s.wrong_rate * 100 + "%" }} />
                    </span>
                    <span className={cn("xl:w-14", s.wrong_rate > .5 && "text-destructive")}>{formatPercent(s.wrong_rate)}</span>
                  </div>
                </td>
                <td>{formatSeconds(s.avg_time)}</td>
                <td className="w-10">
                  <Link href={`/diagnosis?module=${encodeURIComponent(s.module)}`} title={`诊断${s.module}`} aria-label={`诊断${s.module}`} className="inline-flex min-h-11 w-full items-center justify-end text-primary hover:text-foreground">
                    <FileChartColumn size={17} aria-hidden="true" />
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="py-4 text-sm text-muted-foreground">同步粉笔练习报告后可查看模块表现。</p>}
    </section>
  );
}
