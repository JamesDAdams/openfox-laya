import { describe, expect, it, vi } from "vitest";
import { LAYA_STEP_TYPE_ID, buildLayaStepType } from "./step.js";
import type { LayaClient } from "./client.js";
import type { LayaPrediction } from "./types.js";
import type { PluginWorkflowStepContext } from "./openfox.js";

function fakeClient(predict: ReturnType<typeof vi.fn>): LayaClient {
  return { predict } as unknown as LayaClient;
}

const CONTEXT: PluginWorkflowStepContext = {
  workflowId: "wf",
  stepId: "gate",
  sessionId: "s1",
  workdir: "/tmp",
  config: {},
  variables: {},
};

describe("laya workflow step type", () => {
  it("declares the expected id, label and parameters", () => {
    const stepType = buildLayaStepType({
      getClient: async () => fakeClient(vi.fn()),
    });
    expect(stepType.id).toBe(LAYA_STEP_TYPE_ID);
    expect(stepType.label.en).toBe("Laya decision");
    expect(stepType.parameters.map((p) => p.key)).toEqual([
      "state",
      "preset",
      "questions",
      "model",
    ]);
    expect(stepType.parameters[0]!.templateVariables).toContain(
      "previousStepOutput",
    );
  });

  it("returns auto when every answer can be trusted", async () => {
    const predict = vi.fn(async (): Promise<LayaPrediction> => ({
      answers: {
        department: {
          choice: "billing",
          answer_confidence: 0.95,
          prediction_set: ["billing"],
          route: "auto",
        },
      },
    }));
    const stepType = buildLayaStepType({
      getClient: async () => fakeClient(predict),
    });
    const outcome = await stepType.execute({
      ...CONTEXT,
      config: { state: "billed twice", preset: "triage" },
    });
    expect(outcome.result).toBe("auto");
    expect(outcome.output?.["route"]).toBe("auto");
    expect(outcome.output?.["department"]).toBe("billing");
    expect(outcome.output?.["department.confidence"]).toBe("0.9500");
  });

  it("returns review when an answer abstains", async () => {
    const predict = vi.fn(async (): Promise<LayaPrediction> => ({
      answers: { churn: { noul: 0.51, abstain: true, route: "auto" } },
    }));
    const stepType = buildLayaStepType({
      getClient: async () => fakeClient(predict),
    });
    const outcome = await stepType.execute({
      ...CONTEXT,
      config: { state: "x", preset: "triage" },
    });
    expect(outcome.result).toBe("review");
  });

  it("returns review when the prediction set holds several options", async () => {
    const predict = vi.fn(async (): Promise<LayaPrediction> => ({
      answers: {
        dept: {
          choice: "billing",
          route: "review",
          prediction_set: ["billing", "other"],
        },
      },
    }));
    const stepType = buildLayaStepType({
      getClient: async () => fakeClient(predict),
    });
    const outcome = await stepType.execute({
      ...CONTEXT,
      config: { state: "x", preset: "triage" },
    });
    expect(outcome.result).toBe("review");
    expect(outcome.output?.["dept.prediction_set"]).toBe("billing,other");
  });

  it("passes the step config questions through and forwards the model pin", async () => {
    const predict = vi.fn(async (): Promise<LayaPrediction> => ({
      answers: { q: { noul: 0.9, route: "auto" } },
      routing: { model: "multilingual" },
    }));
    const stepType = buildLayaStepType({
      getClient: async () => fakeClient(predict),
    });
    await stepType.execute({
      ...CONTEXT,
      config: {
        state: "Bonjour",
        questions: JSON.stringify({
          q: { type: "noul", instructions: "is it French?" },
        }),
        model: "multilingual",
      },
    });
    const [state, questions, options] = predict.mock.calls[0] as unknown as [
      string,
      Record<string, unknown>,
      Record<string, unknown>,
    ];
    expect(state).toBe("Bonjour");
    expect(Object.keys(questions)).toEqual(["q"]);
    expect(options["model"]).toBe("multilingual");
  });

  it("throws a readable error when the state is missing", async () => {
    const stepType = buildLayaStepType({
      getClient: async () => fakeClient(vi.fn()),
    });
    await expect(stepType.execute({ ...CONTEXT, config: {} })).rejects.toThrow(
      /"state" is required/,
    );
  });
});
