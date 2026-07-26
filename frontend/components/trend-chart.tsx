"use client";

// 轻量级错题率趋势图，用纯 SVG 绘制，避免额外图表库依赖。
import type { TrendPoint } from "@/lib/types";

export function TrendChart({ data }: { data: TrendPoint[] }) {
  if (!data || data.length === 0) {
    return (
      <div className="flex h-48 items-center justify-center text-sm text-muted-foreground">
        暂无趋势数据
      </div>
    );
  }

  const W = 640;
  const H = 200;
  const PAD = 28;

  const n = data.length;
  const maxRate = Math.max(0.2, ...data.map((d) => d.wrong_rate));

  // x 坐标：均分；y 坐标：错题率映射到高度
  const xOf = (i: number) =>
    n === 1 ? W / 2 : PAD + (i * (W - 2 * PAD)) / (n - 1);
  const yOf = (rate: number) =>
    H - PAD - (rate / maxRate) * (H - 2 * PAD);

  const points = data.map((d, i) => `${xOf(i)},${yOf(d.wrong_rate)}`);
  const polyline = points.join(" ");

  // 面积填充路径
  const area =
    `M ${xOf(0)},${H - PAD} ` +
    data.map((d, i) => `L ${xOf(i)},${yOf(d.wrong_rate)}`).join(" ") +
    ` L ${xOf(n - 1)},${H - PAD} Z`;

  return (
    <div className="w-full overflow-x-auto">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="h-52 w-full"
        preserveAspectRatio="none"
      >
        {/* 网格基线 */}
        {[0.25, 0.5, 0.75, 1].map((f) => (
          <line
            key={f}
            x1={PAD}
            x2={W - PAD}
            y1={H - PAD - f * (H - 2 * PAD)}
            y2={H - PAD - f * (H - 2 * PAD)}
            className="stroke-border"
            strokeWidth={1}
            strokeDasharray="4 4"
          />
        ))}

        <path d={area} className="fill-primary/10" />
        <polyline
          points={polyline}
          className="fill-none stroke-primary"
          strokeWidth={2}
          strokeLinejoin="round"
          strokeLinecap="round"
        />

        {data.map((d, i) => (
          <g key={i}>
            <circle
              cx={xOf(i)}
              cy={yOf(d.wrong_rate)}
              r={3}
              className="fill-primary"
            />
          </g>
        ))}
      </svg>
      <div className="mt-1 flex justify-between px-6 text-[10px] text-muted-foreground">
        <span>{data[0]?.day?.slice(5)}</span>
        <span>{data[n - 1]?.day?.slice(5)}</span>
      </div>
    </div>
  );
}
