import type {
  LayaHealth,
  LayaPrediction,
  LayaPredictOptions,
  LayaQuestions,
  LayaServerConfig,
  LayaState,
} from "./types.js";

export class LayaConnectionError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "LayaConnectionError";
  }
}

export class LayaApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "LayaApiError";
  }
}

export class LayaTimeoutError extends Error {
  constructor(readonly timeoutMs: number) {
    super(`Laya request timed out after ${timeoutMs} ms`);
    this.name = "LayaTimeoutError";
  }
}

const DEFAULT_TIMEOUT_MS = 180_000;

function joinUrl(baseUrl: string, path: string): string {
  const base = baseUrl.replace(/\/+$/, "");
  return `${base}${path}`;
}

function normalizeErrorDetail(body: unknown): string | undefined {
  if (!body || typeof body !== "object") return undefined;
  const record = body as Record<string, unknown>;
  const detail = record["detail"];
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail) || (detail && typeof detail === "object"))
    return JSON.stringify(detail);
  const error = record["error"];
  if (error && typeof error === "object") {
    const message = (error as Record<string, unknown>)["message"];
    if (typeof message === "string") return message;
  }
  if (typeof record["message"] === "string") return record["message"];
  return undefined;
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/**
 * Minimal typed client for a `laya-serve` deployment (the Jev-compatible HTTP
 * API). Deliberately dependency-free: `fetch` + `AbortController` only.
 */
export class LayaClient {
  private readonly baseUrl: string;
  private readonly apiKey: string | undefined;
  private readonly timeoutMs: number;

  constructor(config: LayaServerConfig) {
    this.baseUrl = config.baseUrl;
    this.apiKey = config.apiKey;
    this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  getBaseUrl(): string {
    return this.baseUrl;
  }

  private buildHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      "content-type": "application/json",
    };
    if (this.apiKey) headers["authorization"] = `Bearer ${this.apiKey}`;
    return headers;
  }

  private async request(
    path: string,
    init: RequestInit,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onAbort = () => controller.abort();
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      return await fetch(joinUrl(this.baseUrl, path), {
        ...init,
        signal: controller.signal,
      });
    } catch (error) {
      if (controller.signal.aborted) {
        if (signal?.aborted) throw error;
        throw new LayaTimeoutError(timeoutMs);
      }
      throw new LayaConnectionError(
        `Cannot reach laya-serve at ${this.baseUrl}: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }
  }

  async health(options?: {
    timeoutMs?: number;
    signal?: AbortSignal;
    authenticated?: boolean;
  }): Promise<LayaHealth> {
    const headers = options?.authenticated === false ? {} : this.buildHeaders();
    const response = await this.request(
      "/health",
      { method: "GET", headers },
      options?.timeoutMs ?? 5_000,
      options?.signal,
    );
    const body = await readJson(response);
    if (!response.ok) {
      throw new LayaApiError(
        response.status,
        normalizeErrorDetail(body) ?? `HTTP ${response.status}`,
        body,
      );
    }
    return (body ?? { status: "ok" }) as LayaHealth;
  }

  async predict(
    state: LayaState,
    questions: LayaQuestions,
    options: LayaPredictOptions = {},
  ): Promise<LayaPrediction> {
    const body: Record<string, unknown> = { state, questions };
    if (options.model) body["model"] = options.model;
    if (options.task) body["task"] = options.task;
    if (options.lang) body["lang"] = options.lang;
    if (options.maxLen !== undefined) body["max_len"] = options.maxLen;
    if (options.headMaxLen !== undefined)
      body["head_max_len"] = options.headMaxLen;
    if (options.minConfidence !== undefined)
      body["min_confidence"] = options.minConfidence;

    const response = await this.request(
      "/v1/systemone",
      {
        method: "POST",
        headers: this.buildHeaders(),
        body: JSON.stringify(body),
      },
      options.timeoutMs ?? this.timeoutMs,
      options.signal,
    );
    const payload = await readJson(response);
    if (!response.ok) {
      throw new LayaApiError(
        response.status,
        normalizeErrorDetail(payload) ??
          `laya-serve returned HTTP ${response.status}`,
        payload,
      );
    }
    if (!payload || typeof payload !== "object" || !("answers" in payload)) {
      throw new LayaApiError(
        response.status,
        "Malformed laya-serve response (missing answers)",
        payload,
      );
    }
    return payload as LayaPrediction;
  }

  async predictBatch(
    states: LayaState[],
    questions: LayaQuestions,
    options: LayaPredictOptions & {
      batchSize?: number;
      sortByLength?: boolean;
    } = {},
  ): Promise<{
    results: LayaPrediction[];
    total_usage?: Record<string, unknown>;
  }> {
    const body: Record<string, unknown> = { states, questions };
    if (options.model) body["model"] = options.model;
    if (options.batchSize !== undefined) body["batch_size"] = options.batchSize;
    if (options.sortByLength !== undefined)
      body["sort_by_length"] = options.sortByLength;
    if (options.minConfidence !== undefined)
      body["min_confidence"] = options.minConfidence;

    const response = await this.request(
      "/v1/systemone/batch",
      {
        method: "POST",
        headers: this.buildHeaders(),
        body: JSON.stringify(body),
      },
      options.timeoutMs ?? this.timeoutMs,
      options.signal,
    );
    const payload = await readJson(response);
    if (!response.ok) {
      throw new LayaApiError(
        response.status,
        normalizeErrorDetail(payload) ??
          `laya-serve returned HTTP ${response.status}`,
        payload,
      );
    }
    return payload as {
      results: LayaPrediction[];
      total_usage?: Record<string, unknown>;
    };
  }

  async route(
    state: LayaState,
    questions: LayaQuestions = {},
    options: LayaPredictOptions & { explain?: boolean } = {},
  ): Promise<{
    model: string;
    repo: string | null;
    reason: string;
    diagnostic?: unknown;
  }> {
    const body: Record<string, unknown> = { state, questions };
    if (options.model) body["model"] = options.model;
    if (options.lang) body["lang"] = options.lang;
    if (options.explain !== undefined) body["explain"] = options.explain;

    const response = await this.request(
      "/v1/route",
      {
        method: "POST",
        headers: this.buildHeaders(),
        body: JSON.stringify(body),
      },
      options.timeoutMs ?? 30_000,
      options.signal,
    );
    const payload = await readJson(response);
    if (!response.ok) {
      throw new LayaApiError(
        response.status,
        normalizeErrorDetail(payload) ??
          `laya-serve returned HTTP ${response.status}`,
        payload,
      );
    }
    return payload as {
      model: string;
      repo: string | null;
      reason: string;
      diagnostic?: unknown;
    };
  }
}
