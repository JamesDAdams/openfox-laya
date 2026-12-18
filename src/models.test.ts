import { describe, it, expect } from "vitest";
import {
  DEFAULT_SYSTEM_ONE,
  LAYA_MODELS,
  SYSTEM_ONE_MODEL_ID,
  parseCriteria,
  questionsForModel,
  renderDecision,
  systemOneFromAgentConfig,
  systemOneQuestion,
  systemOneQuestionType,
} from "./models.js";

describe("system one model", () => {
  it("is the first pickable model and is flagged configurable", () => {
    expect(LAYA_MODELS[0]!.id).toBe(SYSTEM_ONE_MODEL_ID);
    expect(LAYA_MODELS[0]!.configurable).toBe(true);
  });

  it("keeps the fixed models non-configurable", () => {
    const others = LAYA_MODELS.filter((m) => m.id !== SYSTEM_ONE_MODEL_ID);
    expect(others.length).toBeGreaterThan(0);
    expect(others.every((m) => m.configurable === undefined)).toBe(true);
  });
});

describe("systemOneQuestionType", () => {
  it("accepts every TypeSafe primitive", () => {
    for (const type of ["choice", "score", "noul", "box"] as const) {
      expect(systemOneQuestionType(type)).toBe(type);
    }
  });

  it("falls back to choice for an unknown value", () => {
    expect(systemOneQuestionType("nope")).toBe("choice");
    expect(systemOneQuestionType(undefined)).toBe("choice");
  });
});

describe("parseCriteria", () => {
  it("parses a label=description textarea for choice", () => {
    expect(parseCriteria("choice", "billing=invoices\nsales=pricing")).toEqual({
      billing: "invoices",
      sales: "pricing",
    });
  });

  it("uses the label as description when only a label is given", () => {
    expect(parseCriteria("choice", "a\nb")).toEqual({ a: "a", b: "b" });
  });

  it("parses an ordered level list for score", () => {
    expect(parseCriteria("score", "low, medium, high")).toEqual([
      "low",
      "medium",
      "high",
    ]);
  });

  it("parses JSON input", () => {
    expect(parseCriteria("choice", '{"a":"first"}')).toEqual({ a: "first" });
    expect(parseCriteria("score", '["low","high"]')).toEqual(["low", "high"]);
  });

  it("returns an empty payload for noul and box", () => {
    expect(parseCriteria("noul", "ignored")).toEqual({});
    expect(parseCriteria("box", "ignored")).toEqual({});
  });

  it("returns an empty payload for blank input", () => {
    expect(parseCriteria("choice", "")).toEqual({});
    expect(parseCriteria("score", "   ")).toEqual([]);
  });
});

describe("systemOneQuestion", () => {
  it("builds a choice question with criteria", () => {
    expect(
      systemOneQuestion({
        questionType: "choice",
        instructions: "Which team?",
        criteria: { a: "first" },
      }),
    ).toEqual({
      [SYSTEM_ONE_MODEL_ID]: {
        type: "choice",
        instructions: "Which team?",
        criteria: { a: "first" },
      },
    });
  });

  it("builds a score question with ordered levels", () => {
    expect(
      systemOneQuestion({
        questionType: "score",
        instructions: "How urgent?",
        criteria: ["low", "high"],
      }),
    ).toEqual({
      [SYSTEM_ONE_MODEL_ID]: {
        type: "score",
        instructions: "How urgent?",
        criteria: ["low", "high"],
      },
    });
  });

  it("omits criteria for noul", () => {
    const question = systemOneQuestion({
      questionType: "noul",
      instructions: "Is this true?",
      criteria: {},
    });
    expect(question).toEqual({
      [SYSTEM_ONE_MODEL_ID]: { type: "noul", instructions: "Is this true?" },
    });
  });

  it("omits criteria for box", () => {
    const question = systemOneQuestion({
      questionType: "box",
      instructions: "the mug in `photo`",
      criteria: {},
    });
    expect(question).toEqual({
      [SYSTEM_ONE_MODEL_ID]: {
        type: "box",
        instructions: "the mug in `photo`",
      },
    });
  });
});

describe("questionsForModel", () => {
  it("uses the caller config for system-one", () => {
    expect(
      questionsForModel(SYSTEM_ONE_MODEL_ID, {
        systemOne: {
          questionType: "score",
          instructions: "Rate it",
          criteria: ["bad", "good"],
        },
      }),
    ).toEqual({
      [SYSTEM_ONE_MODEL_ID]: {
        type: "score",
        instructions: "Rate it",
        criteria: ["bad", "good"],
      },
    });
  });

  it("falls back to the default system-one config", () => {
    expect(questionsForModel(SYSTEM_ONE_MODEL_ID)).toEqual(
      systemOneQuestion(DEFAULT_SYSTEM_ONE),
    );
  });

  it("still builds fixed models from their baked-in criteria", () => {
    expect(questionsForModel("churn")).toEqual({
      churn: {
        type: "noul",
        instructions: "Does the author threaten to cancel or leave?",
      },
    });
  });
});

describe("renderDecision for system one", () => {
  it("renders a choice answer", () => {
    const text = renderDecision(
      SYSTEM_ONE_MODEL_ID,
      {
        answers: {
          [SYSTEM_ONE_MODEL_ID]: {
            choice: "billing",
            confidence: 0.9,
            probabilities: { billing: 0.9, sales: 0.1 },
          },
        },
      },
      {
        systemOne: {
          questionType: "choice",
          instructions: "Which team?",
          criteria: { billing: "invoices", sales: "pricing" },
        },
      },
    );
    expect(text).toContain("**billing**");
    expect(text).toContain("confidence: 0.900");
  });

  it("labels a score with its level from the caller config", () => {
    const text = renderDecision(
      SYSTEM_ONE_MODEL_ID,
      { answers: { [SYSTEM_ONE_MODEL_ID]: { score: 1 } } },
      {
        systemOne: {
          questionType: "score",
          instructions: "How urgent?",
          criteria: ["low", "high"],
        },
      },
    );
    expect(text).toContain("**1** (high)");
  });

  it("renders a box answer with its four edges", () => {
    const text = renderDecision(SYSTEM_ONE_MODEL_ID, {
      answers: {
        [SYSTEM_ONE_MODEL_ID]: {
          box: { top: 0.25, bottom: 0.82, left: 0.44, right: 0.84 },
          confidence: 0.92,
        },
      },
    });
    expect(text).toContain("**box**");
    expect(text).toContain("top 0.250");
    expect(text).toContain("confidence: 0.920");
  });
});

describe("criteria from the agent editor list fields", () => {
  it("builds choice criteria from { label, description } rows", () => {
    const config = {
      questionType: "choice",
      criteriaChoice: JSON.stringify([
        { label: "billing", description: "invoices, payments" },
        { label: "technical", description: "bugs, outages" },
      ]),
    } as Record<string, unknown>;
    expect(
      systemOneFromAgentConfig(config, DEFAULT_SYSTEM_ONE).criteria,
    ).toEqual({
      billing: "invoices, payments",
      technical: "bugs, outages",
    });
  });

  it("builds ordered score levels from { description } rows", () => {
    const config = {
      questionType: "score",
      criteriaScore: JSON.stringify([
        { description: "no time pressure" },
        { description: "soon" },
        { description: "blocking issue" },
      ]),
    } as Record<string, unknown>;
    expect(
      systemOneFromAgentConfig(config, DEFAULT_SYSTEM_ONE).criteria,
    ).toEqual(["no time pressure", "soon", "blocking issue"]);
  });

  it("takes no criteria for noul and box", () => {
    for (const questionType of ["noul", "box"] as const) {
      const config = {
        questionType,
        criteriaChoice: JSON.stringify([
          { label: "ignored", description: "ignored" },
        ]),
        criteriaScore: JSON.stringify([{ description: "ignored" }]),
      } as Record<string, unknown>;
      const resolved = systemOneFromAgentConfig(config, DEFAULT_SYSTEM_ONE);
      expect(resolved.criteria).toEqual(DEFAULT_SYSTEM_ONE.criteria);
    }
  });

  it("falls back to the legacy single criteria field", () => {
    const config = {
      questionType: "choice",
      criteria: JSON.stringify([{ label: "a", description: "first" }]),
    } as Record<string, unknown>;
    expect(
      systemOneFromAgentConfig(config, DEFAULT_SYSTEM_ONE).criteria,
    ).toEqual({ a: "first" });
  });

  it("uses the label as the description when the row has none", () => {
    const config = {
      questionType: "choice",
      criteriaChoice: JSON.stringify([{ label: "other" }]),
    } as Record<string, unknown>;
    expect(
      systemOneFromAgentConfig(config, DEFAULT_SYSTEM_ONE).criteria,
    ).toEqual({ other: "other" });
  });

  it("falls back to the plugin settings when the list is empty", () => {
    const config = { questionType: "score", criteriaScore: "[]" } as Record<
      string,
      unknown
    >;
    const fallback = {
      questionType: "score" as const,
      instructions: "q",
      criteria: ["low", "high"],
    };
    expect(systemOneFromAgentConfig(config, fallback).criteria).toEqual([
      "low",
      "high",
    ]);
  });
});
