import type { DashboardData } from "@/lib/types";
import { formatPercent } from "@/lib/utils";

const month = new Intl.DateTimeFormat("zh-CN", { month: "long", timeZone: "Asia/Shanghai" });
const weekday = new Intl.DateTimeFormat("zh-CN", { weekday: "long", timeZone: "Asia/Shanghai" });

export function PracticeSummary({ data, actions }: { data: DashboardData; actions: React.ReactNode }) {
  const today = data.trend.at(-1)?.day;
  return (
    <section aria-label="练习概况" className="mb-5 grid grid-cols-[1fr_auto] items-center gap-x-1 gap-y-1 sm:mb-9 sm:gap-x-6">
      <h2 className="text-xl font-bold leading-tight min-[380px]:text-[22px] sm:text-[32px]">
        今天刷了 <span className="font-serif text-[1.4em] font-normal lining-nums">{data.today_done.toLocaleString("zh-CN")}</span> 道题
      </h2>
      <div className="flex items-center gap-0.5 sm:row-span-2 sm:gap-3">
        {today && <time dateTime={today} className="mr-1 hidden grid-flow-col grid-rows-2 items-center gap-x-3 border-r pr-6 text-[13px] leading-5 text-muted-foreground md:grid">
          <span className="row-span-2 font-serif text-[40px] leading-none text-foreground">{today.slice(-2)}</span>
          <span>{month.format(new Date(today))}</span>
          <span>{weekday.format(new Date(today))}</span>
        </time>}
        {actions}
      </div>
      <p className="col-span-full flex flex-wrap gap-x-4 gap-y-1 text-[13px] leading-6 text-muted-foreground sm:col-span-1 sm:text-sm">
        <span>答对 {data.today_done - data.today_wrong} 道</span>
        <span>答错 {data.today_wrong} 道</span>
        <span>{data.today_done ? "错题率 " + formatPercent(data.today_wrong_rate) : "今天尚未练习"}</span>
        <span className="hidden lg:inline">累计刷题 {data.total_questions.toLocaleString("zh-CN")} 道，答错 {data.total_wrong.toLocaleString("zh-CN")} 道</span>
      </p>
      {data.undated_attempts > 0 && (
        <p className="col-span-full mt-1 text-[13px] text-muted-foreground">按北京时间统计，{data.undated_attempts} 道无日期作答只计入累计。</p>
      )}
    </section>
  );
}
