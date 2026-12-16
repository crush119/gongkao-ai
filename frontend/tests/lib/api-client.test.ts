import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ApiError,
  request,
  setAuthTokenProvider,
} from "@/lib/api/client";

describe("api client", () => {
  afterEach(() => {
    setAuthTokenProvider(null);
    vi.restoreAllMocks();
  });

  it("parses JSON response and injects optional auth token", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );
    vi.stubGlobal("fetch", fetchMock);
    setAuthTokenProvider(() => "secret-token");

    const data = await request<{ ok: boolean }>("/health");
    expect(data).toEqual({ ok: true });

    const [, init] = fetchMock.mock.calls[0];
    const headers = init.headers as Headers;
    expect(headers.get("Authorization")).toBe("Bearer secret-token");
  });

  it("throws typed ApiError with FastAPI string or array detail", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ detail: "题目不存在" }), {
          status: 404,
          statusText: "Not Found",
        })
      )
    );

    await expect(request("/api/questions/999")).rejects.toMatchObject({
      name: "ApiError",
      status: 404,
      detail: "题目不存在",
    });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({ detail: [{ msg: "字段必填" }, { msg: "格式非法" }] }),
          { status: 422 }
        )
      )
    );

    await expect(request("/api/questions")).rejects.toThrow(
      "API 422: 字段必填；格式非法"
    );
  });

  it("returns undefined on empty body and throws timeout ApiError on expiry", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 204 })));
    const empty = await request<void>("/api/questions/1", { method: "DELETE" });
    expect(empty).toBeUndefined();

    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(
        (_url: string, init?: RequestInit) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () =>
              reject(new DOMException("Aborted", "AbortError"))
            );
          })
      )
    );

    await expect(
      request("/api/agent/diagnose", { timeoutMs: 15 })
    ).rejects.toSatisfy((err: unknown) => err instanceof ApiError && err.isTimeout);
  });
});
