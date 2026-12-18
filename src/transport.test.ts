import { describe, expect, it, vi } from "vitest";
import {
  LAYA_MODELS,
  findLayaModel,
  questionsForModel,
  renderDecision,
} from "./models.js";
import { createLayaTransport, stateFromMessages } from "./transport.js";
import type { LayaClient } from "./client.js";
import type { LLMCompletionRequest } from "./openfox.js";

describe("Laya models", () => {
  it("exposes a stable, unique set of decision models", () => {
    const ids = LAYA_MODELS.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain("triage");
    expect(ids).toContain("guard");
  });

  it("falls back to the first model for an unknown id", () => {
    expect(findLayaModel("nope").id).toBe(LAYA_MODELS[0]!.id);
    expect(findLayaModel(undefined).id).toBe(LAYA_MODELS[0]!.id);
  });

  it("builds the right question type per model", () => {
    expect(
      (questionsForModel("triage")["triage"] as { type: string }).type,
    ).toBe("choice");
    expect(
      (questionsForModel("urgency")["urgency"] as { type: string }).type,
    ).toBe("score");
    expect((questionsForModel("churn")["churn"] as { type: string }).type).toBe(
      "noul",
    );
  });

  it("renders a choice answer with probabilities", () => {
    const text = renderDecision("triage", {
      answers: {
        triage: {
          choice: "billing",
          answer_confidence: 0.912,
          probabilities: { billing: 0.912, technical: 0.05, other: 0.038 },
          route: "auto",
        },
      },
      routing: { model: "english" },
    });
    expect(text).toContain("**billing**");
    expect(text).toContain("confidence: 0.912");
    expect(text).toContain("billing 91%");
    expect(text).toContain("checkpoint: english");
  });

  it("renders a yes/no answer", () => {
    expect(
      renderDecision("churn", { answers: { churn: { noul: 0.87 } } }),
    ).toContain("**yes**");
    expect(
      renderDecision("churn", { answers: { churn: { noul: 0.12 } } }),
    ).toContain("**no**");
  });

  it("reports an abstention and an ambiguous set", () => {
    const text = renderDecision("triage", {
      answers: {
        triage: {
          choice: "billing",
          abstain: true,
          prediction_set: ["billing", "other"],
          route: "review",
        },
      },
    });
    expect(text).toContain("abstained");
    expect(text).toContain("ambiguous");
    expect(text).toContain("route: review");
  });

  it("handles a missing answer", () => {
    expect(renderDecision("triage", { answers: {} })).toContain(
      "no answer returned",
    );
  });
});

describe("Laya transport", () => {
  const predict = vi.fn(async () => ({
    answers: { triage: { choice: "billing", answer_confidence: 0.9 } },
    usage: { input_tokens: 12, output_tokens: 0 },
  }));
  const client = { predict } as unknown as LayaClient;

  const request = (text: string): LLMCompletionRequest => ({
    messages: [
      { role: "system", content: "you are a bot" },
      { role: "user", content: text },
    ],
  });

  it("keeps only the user's text, dropping system and assistant turns", () => {
    const state = stateFromMessages({
      messages: [
        { role: "system", content: "sys" },
        { role: "user", content: "first" },
        { role: "assistant", content: "answer" },
        { role: "user", content: "second" },
      ],
    });
    expect(state).toBe("first\n\nsecond");
  });

  it("lists every Laya model with a context window", async () => {
    const transport = createLayaTransport({ getClient: async () => client });
    const models = await transport.listModels({ providerId: "laya" });
    expect(models).toHaveLength(LAYA_MODELS.length);
    expect(models[0]!.contextWindow).toBeGreaterThan(0);
  });

  it("completes by calling the decision engine for the selected model", async () => {
    const transport = createLayaTransport({ getClient: async () => client });
    const response = await transport.complete(request("billed twice"), {
      providerId: "laya",
      catalogModel: "triage",
    });
    expect(response.content).toContain("billing");
    expect(response.finishReason).toBe("stop");
    expect(response.usage.inputTokens).toBe(12);
    const [, questions] = predict.mock.calls[0] as unknown as [
      string,
      Record<string, unknown>,
    ];
    expect(Object.keys(questions)).toEqual(["triage"]);
  });

  it("streams the single answer as one delta then done", async () => {
    const transport = createLayaTransport({ getClient: async () => client });
    const events: { type: string }[] = [];
    for await (const event of transport.stream(request("hi"), {
      providerId: "laya",
      catalogModel: "triage",
    })) {
      events.push({ type: event.type });
    }
    expect(events.map((e) => e.type)).toEqual(["text_delta", "done"]);
  });

  it("forwards minConfidence and the abort signal", async () => {
    const transport = createLayaTransport({
      getClient: async () => client,
      minConfidence: () => 0.8,
      timeoutMs: () => 5000,
    });
    const controller = new AbortController();
    await transport.complete(
      { ...request("x"), signal: controller.signal },
      { providerId: "laya" },
    );
    const options = (
      predict.mock.calls.at(-1) as unknown as [
        unknown,
        unknown,
        Record<string, unknown>,
      ]
    )[2];
    expect(options["minConfidence"]).toBe(0.8);
    expect(options["timeoutMs"]).toBe(5000);
    expect(options["signal"]).toBe(controller.signal);
  });

  it("yields an error event instead of throwing when the engine fails", async () => {
    const transport = createLayaTransport({
      getClient: async () => {
        throw new Error("laya-serve is down");
      },
    });
    const events: { type: string; error?: string }[] = [];
    for await (const event of transport.stream(request("x"), {
      providerId: "laya",
    })) {
      events.push(event as { type: string; error?: string });
    }
    expect(events).toHaveLength(1);
    expect(events[0]!.type).toBe("error");
    expect(events[0]!.error).toContain("laya-serve is down");
  });

  it("sends the configured System One question for the system-one model", async () => {
    const predict = vi.fn(async () => ({
      answers: { "system-one": { score: 1, confidence: 0.8 } },
    }));
    const client = { predict } as unknown as LayaClient;
    const transport = createLayaTransport({
      getClient: async () => client,
      systemOne: () => ({
        questionType: "score",
        instructions: "How urgent is this?",
        criteria: ["low", "high"],
      }),
    });

    const response = await transport.complete(request("on fire"), {
      providerId: "laya",
      catalogModel: "system-one",
    });

    expect(predict).toHaveBeenCalledWith(
      "on fire",
      {
        "system-one": {
          type: "score",
          instructions: "How urgent is this?",
          criteria: ["low", "high"],
        },
      },
      expect.anything(),
    );
    expect(response.content).toContain("**1** (high)");
  });

  it("falls back to the default System One question when no config is given", async () => {
    const predict = vi.fn(async () => ({
      answers: { "system-one": { choice: "yes" } },
    }));
    const client = { predict } as unknown as LayaClient;
    const transport = createLayaTransport({ getClient: async () => client });

    await transport.complete(request("hello"), {
      providerId: "laya",
      catalogModel: "system-one",
    });

    const call = predict.mock.calls[0] as unknown as [
      string,
      Record<string, unknown>,
    ];
    expect((call[1]["system-one"] as { type: string }).type).toBe("choice");
  });
});
