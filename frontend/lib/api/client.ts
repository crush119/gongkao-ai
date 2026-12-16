// 底层 HTTP 客户端：强类型错误、可配置超时、外部 AbortSignal 联动、预留鉴权头钩子。

export const API_BASE = (
  process.env.NEXT_PUBLIC_API_BASE || "http://localhost:8002"
).replace(/\/$/, "");

export const DEFAULT_TIMEOUT_MS = 15_000;
export const LLM_TIMEOUT_MS = 300_000;

export class ApiError extends Error {
  readonly status: number;
  readonly detail: string;
  readonly path: string;
  readonly isTimeout: boolean;
  readonly isNetworkError: boolean;

  constructor(options: {
    status: number;
    detail: string;
    path: string;
    isTimeout?: boolean;
    isNetworkError?: boolean;
  }) {
    const message =
      options.status > 0
        ? `API ${options.status}: ${options.detail}`
        : options.detail;
    super(message);
    this.name = "ApiError";
    this.status = options.status;
    this.detail = options.detail;
    this.path = options.path;
    this.isTimeout = Boolean(options.isTimeout);
    this.isNetworkError = Boolean(options.isNetworkError);
  }
}

type AuthTokenProvider = () => string | null | undefined;
let authTokenProvider: AuthTokenProvider | null = null;

/** Phase F2 预留：后续后端启用鉴权时注入 Token 读取函数。 */
export function setAuthTokenProvider(provider: AuthTokenProvider | null): void {
  authTokenProvider = provider;
}

export interface RequestOptions extends Omit<RequestInit, "signal"> {
  signal?: AbortSignal;
  timeoutMs?: number;
}

function extractErrorDetail(body: unknown, fallback: string): string {
  if (!body || typeof body !== "object") return fallback;
  const detail = (body as { detail?: unknown }).detail;
  if (typeof detail === "string" && detail.trim()) return detail;
  if (Array.isArray(detail) && detail.length > 0) {
    const messages = detail
      .map((item) =>
        item && typeof item === "object" && "msg" in item
          ? String((item as { msg: unknown }).msg)
          : String(item)
      )
      .filter(Boolean);
    if (messages.length > 0) return messages.join("；");
  }
  return fallback;
}

export async function request<T>(
  path: string,
  options: RequestOptions = {}
): Promise<T> {
  const { signal: externalSignal, timeoutMs = DEFAULT_TIMEOUT_MS, headers, ...rest } = options;

  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : null;

  const mergedHeaders = new Headers(headers);
  if (rest.body !== undefined && !mergedHeaders.has("Content-Type")) {
    mergedHeaders.set("Content-Type", "application/json");
  }
  const token = authTokenProvider?.();
  if (token && !mergedHeaders.has("Authorization")) {
    mergedHeaders.set("Authorization", `Bearer ${token}`);
  }

  try {
    const res = await fetch(`${API_BASE}${path}`, {
      ...rest,
      headers: mergedHeaders,
      signal: controller.signal,
      cache: "no-store",
    });

    if (!res.ok) {
      let detail = res.statusText || "请求失败";
      try {
        const body = await res.json();
        detail = extractErrorDetail(body, detail);
      } catch {
        // 响应体非 JSON 时保留状态文本
      }
      throw new ApiError({ status: res.status, detail, path });
    }

    const text = await res.text();
    if (!text) return undefined as T;
    return JSON.parse(text) as T;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (timedOut) {
      throw new ApiError({
        status: 0,
        detail: `请求超时（>${Math.round(timeoutMs / 1000)} 秒），请检查后端或模型服务响应`,
        path,
        isTimeout: true,
      });
    }
    if (externalSignal?.aborted) {
      throw err;
    }
    throw new ApiError({
      status: 0,
      detail: err instanceof Error ? err.message : "网络连接失败，请确认后端已启动",
      path,
      isNetworkError: true,
    });
  } finally {
    if (timer) clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener("abort", onExternalAbort);
    }
  }
}
