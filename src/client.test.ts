import { describe, expect, it, vi } from "vitest";
import {
  LayaApiError,
  LayaClient,
  LayaConnectionError,
  LayaTimeoutError,
} from "./client.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("LayaClient", () => {
  it("posts a prediction and returns the parsed payload", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        model: "english",
        answers: { dept: { choice: "billing" } },
        routing: { model: "english" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = new LayaClient({ baseUrl: "http://127.0.0.1:8000/" });
    const result = await client.predict("billed twice", {
      dept: {
        type: "choice",
        instructions: "which team?",
        criteria: { billing: "refunds" },
      },
    });

    expect(result.answers["dept"]!.choice).toBe("billing");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("http://127.0.0.1:8000/v1/systemone");
    expect(init.method).toBe("POST");
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body["state"]).toBe("billed twice");
    expect(body["questions"]).toBeTruthy();
    vi.unstubAllGlobals();
  });

  it("sends the bearer token only when configured", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ answers: {} }));
    vi.stubGlobal("fetch", fetchMock);

    await new LayaClient({ baseUrl: "http://x", apiKey: "secret" }).predict(
      "s",
      {},
    );
    const withKey = (
      fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    )[1];
    expect((withKey.headers as Record<string, string>)["authorization"]).toBe(
      "Bearer secret",
    );

    await new LayaClient({ baseUrl: "http://x" }).predict("s", {});
    const withoutKey = (
      fetchMock.mock.calls[1] as unknown as [string, RequestInit]
    )[1];
    expect(
      (withoutKey.headers as Record<string, string>)["authorization"],
    ).toBeUndefined();
    vi.unstubAllGlobals();
  });

  it("maps FastAPI {detail} errors to LayaApiError", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ detail: "invalid questions" }, 422)),
    );
    const client = new LayaClient({ baseUrl: "http://x" });
    await expect(client.predict("s", {})).rejects.toBeInstanceOf(LayaApiError);
    await expect(client.predict("s", {})).rejects.toThrow("invalid questions");
    vi.unstubAllGlobals();
  });

  it("rejects a malformed success payload", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ model: "english" })),
    );
    const client = new LayaClient({ baseUrl: "http://x" });
    await expect(client.predict("s", {})).rejects.toThrow(/missing answers/);
    vi.unstubAllGlobals();
  });

  it("wraps network failures in LayaConnectionError", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("ECONNREFUSED");
      }),
    );
    const client = new LayaClient({ baseUrl: "http://x" });
    await expect(client.predict("s", {})).rejects.toBeInstanceOf(
      LayaConnectionError,
    );
    vi.unstubAllGlobals();
  });

  it("aborts after the timeout with LayaTimeoutError", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init.signal?.addEventListener("abort", () =>
              reject(new DOMException("aborted", "AbortError")),
            );
          }),
      ),
    );
    const client = new LayaClient({ baseUrl: "http://x", timeoutMs: 20 });
    await expect(client.predict("s", {})).rejects.toBeInstanceOf(
      LayaTimeoutError,
    );
    vi.unstubAllGlobals();
  });

  it("reads /health", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({ status: "ok", loaded: ["english"], device: "mps" }),
      ),
    );
    const health = await new LayaClient({ baseUrl: "http://x" }).health();
    expect(health.status).toBe("ok");
    expect(health.loaded).toEqual(["english"]);
    vi.unstubAllGlobals();
  });
});
