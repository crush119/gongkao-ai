import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { TrendChart } from "@/features/dashboard/trend-chart";

it("distinguishes a real zero rate from days without practice", () => {
  const series = Array.from({ length: 14 }, (_, i) => ({
    day: "2026-12-" + String(i + 1).padStart(2, "0"),
    questions_done: i ? 0 : 8, wrong_count: 0, wrong_rate: i ? null : 0,
  }));
  render(<TrendChart data={series} />);
  const day = screen.getByRole("button", { name: /2026-12-01 错题率 0.0%/ });
  fireEvent.click(day);
  expect(screen.getByText("0.0%")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "近 7 天" }));
  expect(screen.getByText("近 7 天暂无练习记录")).toBeVisible();
});
