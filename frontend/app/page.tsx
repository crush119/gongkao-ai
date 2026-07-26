"use client";

import { useEffect, useState } from "react";

import { api } from "@/lib/api";
import type { DashboardData } from "@/lib/types";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { TrendChart } from "@/components/trend-chart";
import { KeypointRadar } from "@/components/keypoint-radar";

function StatCard({
  label,
  value,
  hint,
}: {
  label: string;
  value: string | number;
  hint?: string;
}) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-medium text-muted-foreground">
          {label}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="text-3xl font-bold">{value}</div>
        {hint ? (
          <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
        ) : null}
      </CardContent>
    </Card>
  );
}

export default function DashboardPage() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api
      .dashboard()
      .then(setData)
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return <div className="text-muted-foreground">加载中…</div>;
  }

  if (error) {
    return (
      <Card className="border-destructive/50">
        <CardHeader>
          <CardTitle className="text-destructive">无法连接后端</CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground">
          {error}
          <p className="mt-2">
            请确认后端已启动：
            <code className="ml-1 rounded bg-muted px-1 py-0.5">
              uvicorn app.main:app --reload
            </code>
          </p>
        </CardContent>
      </Card>
    );
  }

  if (!data) return null;

  const pct = (n: number) => `${(n * 100).toFixed(1)}%`;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">工作台</h1>
        <p className="text-sm text-muted-foreground">
          今日刷题概览与弱项追踪
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="今日刷题" value={data.today_done} hint="道" />
        <StatCard
          label="今日错题率"
          value={pct(data.today_wrong_rate)}
          hint={`错 ${data.today_wrong} 道`}
        />
        <StatCard label="累计刷题" value={data.total_questions} hint="道" />
        <StatCard
          label="累计错题"
          value={data.total_wrong}
          hint="道"
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>错题率变化曲线</CardTitle>
          </CardHeader>
          <CardContent>
            {data.trend.length ? (
              <TrendChart data={data.trend} />
            ) : (
              <p className="py-8 text-center text-sm text-muted-foreground">
                暂无数据，去录入或同步一些题目吧
              </p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>最弱的 3 个知识点</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {data.weakest_points.length ? (
              data.weakest_points.map((p, i) => (
                <div
                  key={p}
                  className="flex items-center gap-3 rounded-md border px-3 py-2"
                >
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-destructive/10 text-xs font-semibold text-destructive">
                    {i + 1}
                  </span>
                  <span className="text-sm">{p}</span>
                </div>
              ))
            ) : (
              <p className="text-sm text-muted-foreground">暂无足够数据</p>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>各模块表现</CardTitle>
        </CardHeader>
        <CardContent>
          {data.module_stats.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="pb-2 font-medium">模块</th>
                    <th className="pb-2 font-medium">刷题</th>
                    <th className="pb-2 font-medium">错题</th>
                    <th className="pb-2 font-medium">错题率</th>
                    <th className="pb-2 font-medium">平均用时</th>
                  </tr>
                </thead>
                <tbody>
                  {data.module_stats.map((s) => (
                    <tr key={s.module} className="border-b last:border-0">
                      <td className="py-2">
                        <Badge variant="secondary">{s.module}</Badge>
                      </td>
                      <td className="py-2">{s.total}</td>
                      <td className="py-2">{s.wrong}</td>
                      <td className="py-2">
                        <span
                          className={
                            s.wrong_rate > 0.5
                              ? "font-semibold text-destructive"
                              : ""
                          }
                        >
                          {pct(s.wrong_rate)}
                        </span>
                      </td>
                      <td className="py-2">{s.avg_time.toFixed(0)}s</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">暂无数据</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
