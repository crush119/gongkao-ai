"use client";

// 知识点弱项雷达：纯 SVG 绘制，避免引入图表库。
// 展示各知识点正确率（0~1），正确率越低越靠圆心，直观看出弱项。
import { useEffect, useState } from "react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { api } from "@/lib/api";
import type { RadarData, KeypointStat } from "@/lib/types";

function polar(cx: number, cy: number, r: number, angleDeg: number) {
  const a = ((angleDeg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
}

export function KeypointRadar() {
  const [data, setData] = useState<RadarData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .radar()
      .then(setData)
      .catch((e) => setError(e.message));
  }, []);

  if (error) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>知识点弱项雷达</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-destructive">加载失败：{error}</p>
        </CardContent>
      </Card>
    );
  }

  const points: KeypointStat[] = data?.keypoints ?? [];
  // 雷达最多展示 8 个维度，取最弱的几个（后端已按正确率升序返回）
  const shown = points.slice(0, 8);
  const n = shown.length;

  const size = 300;
  const cx = size / 2;
  const cy = size / 2;
  const maxR = 100;
  const rings = [0.25, 0.5, 0.75, 1];

  // 多边形顶点：每个知识点一个轴，半径 = 正确率
  const dataPoints = shown.map((p, i) => {
    const angle = (360 / Math.max(n, 1)) * i;
    return polar(cx, cy, maxR * p.accuracy, angle);
  });
  const polygon = dataPoints.map((pt) => `${pt.x},${pt.y}`).join(" ");

  return (
    <Card>
      <CardHeader>
        <CardTitle>知识点弱项雷达</CardTitle>
      </CardHeader>
      <CardContent>
        {n === 0 ? (
          <p className="text-sm text-muted-foreground">
            暂无知识点数据。用插件同步粉笔练习报告后，这里会显示各知识点正确率。
          </p>
        ) : (
          <div className="flex flex-col items-center gap-4">
            <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
              {/* 背景网格环 */}
              {rings.map((ring) => (
                <polygon
                  key={ring}
                  points={shown
                    .map((_, i) => {
                      const angle = (360 / Math.max(n, 1)) * i;
                      const pt = polar(cx, cy, maxR * ring, angle);
                      return `${pt.x},${pt.y}`;
                    })
                    .join(" ")}
                  fill="none"
                  stroke="hsl(var(--border))"
                  strokeWidth={1}
                />
              ))}
              {/* 轴线 */}
              {shown.map((_, i) => {
                const angle = (360 / Math.max(n, 1)) * i;
                const pt = polar(cx, cy, maxR, angle);
                return (
                  <line
                    key={i}
                    x1={cx}
                    y1={cy}
                    x2={pt.x}
                    y2={pt.y}
                    stroke="hsl(var(--border))"
                    strokeWidth={1}
                  />
                );
              })}
              {/* 数据多边形 */}
              {n >= 3 && (
                <polygon
                  points={polygon}
                  fill="hsl(var(--primary) / 0.2)"
                  stroke="hsl(var(--primary))"
                  strokeWidth={2}
                />
              )}
              {/* 顶点圆点 */}
              {dataPoints.map((pt, i) => (
                <circle
                  key={i}
                  cx={pt.x}
                  cy={pt.y}
                  r={3}
                  fill="hsl(var(--primary))"
                />
              ))}
            </svg>

            {/* 知识点列表：正确率越低越靠前，标红 */}
            <div className="w-full space-y-2">
              {shown.map((p) => (
                <div key={p.name} className="space-y-1">
                  <div className="flex items-center justify-between text-sm">
                    <span className="flex items-center gap-2">
                      {p.name}
                      {p.accuracy < 0.6 && (
                        <Badge variant="destructive">弱项</Badge>
                      )}
                    </span>
                    <span className="text-muted-foreground">
                      {Math.round(p.accuracy * 100)}% · {p.correct_count}/
                      {p.question_count} · 均 {p.avg_time.toFixed(0)}s
                    </span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-secondary">
                    <div
                      className={
                        p.accuracy < 0.6
                          ? "h-full bg-destructive"
                          : "h-full bg-primary"
                      }
                      style={{ width: `${Math.min(p.accuracy * 100, 100)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
