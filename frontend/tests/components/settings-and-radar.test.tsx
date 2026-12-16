import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { KeypointRadar } from "@/features/dashboard/keypoint-radar";
import { MultiModelSection } from "@/features/settings/multi-model-section";
import { api } from "@/lib/api";

function renderWithQuery(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{ui}</QueryClientProvider>
  );
}

describe("KeypointRadar loading state", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("does not flash empty message while loading", async () => {
    let resolveRadar!: (value: { keypoints: []; weakest: [] }) => void;
    vi.spyOn(api, "radar").mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveRadar = resolve;
        })
    );

    renderWithQuery(<KeypointRadar />);
    expect(screen.queryByText(/暂无知识点数据/)).not.toBeInTheDocument();

    resolveRadar({ keypoints: [], weakest: [] });
    expect(await screen.findByText(/暂无知识点数据/)).toBeInTheDocument();
  });
});

describe("MultiModelSection enabled toggle", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("toggles enabled status via switch and persists through API", async () => {
    vi.spyOn(api, "listModelConfigs").mockResolvedValue([
      {
        id: 7,
        name: "DeepSeek 诊断",
        base_url: "https://api.deepseek.com/v1",
        model_name: "deepseek-chat",
        is_judge: false,
        enabled: true,
        sort_order: 1,
        key_configured: true,
        key_masked: "sk-****1234",
      },
    ]);
    const updateSpy = vi.spyOn(api, "updateModelConfig").mockResolvedValue({
      id: 7,
      name: "DeepSeek 诊断",
      base_url: "https://api.deepseek.com/v1",
      model_name: "deepseek-chat",
      is_judge: false,
      enabled: false,
      sort_order: 1,
      key_configured: true,
      key_masked: "sk-****1234",
    });

    renderWithQuery(<MultiModelSection />);

    const toggle = await screen.findByRole("switch", {
      name: "启用或禁用 DeepSeek 诊断",
    });
    expect(toggle).toHaveAttribute("aria-checked", "true");

    fireEvent.click(toggle);

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith(7, { enabled: false });
    });
  });
});
