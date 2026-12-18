import { describe, expect, it, vi } from "vitest";
import { LAYA_TOOL_NAME, buildLayaTool } from "./tool.js";
import type { LayaClient } from "./client.js";
import type { LayaPrediction } from "./types.js";

const PREDICTION: LayaPrediction = {
  routing: { model: "english" },
  answers: {
    dept: { choice: "billing", answer_confidence: 0.93, route: "auto" },
  },
};

function fakeClient(predict = vi.fn(async () => PREDICTION)): LayaClient {
  return { predict } as unknown as LayaClient;
}

describe("laya_decide tool", () => {
  it("exposes a named tool with a JSON schema", () => {
    const tool = buildLayaTool({
      getClient: async () => fakeClient(),
      isAllowed: () => true,
    });
    expect(tool.name).toBe(LAYA_TOOL_NAME);
    expect(tool.description).toContain("calibrated");
    expect(tool.parameters).toMatchObject({
      type: "object",
      required: ["state"],
    });
  });

  it("exposes a runtime availability gate that follows the AI-use setting", () => {
    let allowed = true;
    const tool = buildLayaTool({
      getClient: async () => fakeClient(),
      isAllowed: () => allowed,
    });
    expect(tool.available?.()).toBe(true);
    allowed = false;
    expect(tool.available?.()).toBe(false);
  });

  it("passes the gate context so a project-scoped setting can be read", () => {
    const seen: Array<{ projectId?: string } | undefined> = [];
    const tool = buildLayaTool({
      getClient: async () => fakeClient(),
      isAllowed: (context) => {
        seen.push(context);
        return context?.projectId !== "blocked";
      },
    });
    expect(tool.available?.({ projectId: "p1" })).toBe(true);
    expect(tool.available?.({ projectId: "blocked" })).toBe(false);
    expect(seen[0]?.projectId).toBe("p1");
  });

  it("refuses a direct call when the project blocks AI use", async () => {
    const predict = vi.fn(async () => PREDICTION);
    const tool = buildLayaTool({
      getClient: async () => fakeClient(predict),
      isAllowed: (context) => context?.projectId !== "blocked",
    });
    const result = await tool.execute(
      { state: "x", preset: "triage" },
      { sessionId: "s", workdir: "/tmp", projectId: "blocked" },
    );
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/disabled for AI calls/);
    expect(predict).not.toHaveBeenCalled();
  });

  it("refuses to run when the AI-use setting is off", async () => {
    const predict = vi.fn(async () => PREDICTION);
    const tool = buildLayaTool({
      getClient: async () => fakeClient(predict),
      isAllowed: () => false,
    });
    const result = await tool.execute(
      { state: "hello" },
      { sessionId: "s", workdir: "/tmp" },
    );
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/disabled for AI calls/);
    expect(predict).not.toHaveBeenCalled();
  });

  it("runs a decision and returns summary plus metadata", async () => {
    const predict = vi.fn(async () => PREDICTION);
    const tool = buildLayaTool({
      getClient: async () => fakeClient(predict),
      isAllowed: () => true,
    });
    const result = await tool.execute(
      {
        state: "We were billed twice",
        questions: JSON.stringify({
          dept: {
            type: "choice",
            instructions: "which?",
            criteria: { billing: "x", tech: "y" },
          },
        }),
      },
      { sessionId: "s", workdir: "/tmp" },
    );
    expect(result.success).toBe(true);
    expect(result.output).toContain("dept=billing");
    expect(result.metadata?.["pluginMetadata"]).toBeTruthy();
    expect(predict).toHaveBeenCalledOnce();
  });

  it("supports a preset instead of inline questions", async () => {
    const predict = vi.fn(async () => PREDICTION);
    const tool = buildLayaTool({
      getClient: async () => fakeClient(predict),
      isAllowed: () => true,
    });
    const result = await tool.execute(
      { state: "hi", preset: "triage" },
      { sessionId: "s", workdir: "/tmp" },
    );
    expect(result.success).toBe(true);
    const questions = (
      predict.mock.calls[0] as unknown as [unknown, Record<string, unknown>]
    )[1];
    expect(Object.keys(questions)).toContain("department");
  });

  it("reports a missing state without calling the server", async () => {
    const predict = vi.fn(async () => PREDICTION);
    const tool = buildLayaTool({
      getClient: async () => fakeClient(predict),
      isAllowed: () => true,
    });
    const result = await tool.execute({}, { sessionId: "s", workdir: "/tmp" });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/"state" is required/);
    expect(predict).not.toHaveBeenCalled();
  });

  it("surfaces client errors as a failed result instead of throwing", async () => {
    const tool = buildLayaTool({
      getClient: async () => {
        throw new Error("laya-serve failed to start");
      },
      isAllowed: () => true,
    });
    const result = await tool.execute(
      { state: "x", preset: "triage" },
      { sessionId: "s", workdir: "/tmp" },
    );
    expect(result.success).toBe(false);
    expect(result.error).toBe("laya-serve failed to start");
  });

  it("forwards minConfidence and the abort signal", async () => {
    const predict = vi.fn(async () => PREDICTION);
    const tool = buildLayaTool({
      getClient: async () => fakeClient(predict),
      isAllowed: () => true,
      minConfidence: () => 0.8,
    });
    const controller = new AbortController();
    await tool.execute(
      { state: "x", preset: "triage" },
      { sessionId: "s", workdir: "/tmp", signal: controller.signal },
    );
    const options = (
      predict.mock.calls[0] as unknown as [
        unknown,
        unknown,
        Record<string, unknown>,
      ]
    )[2];
    expect(options["minConfidence"]).toBe(0.8);
    expect(options["signal"]).toBe(controller.signal);
  });
});
