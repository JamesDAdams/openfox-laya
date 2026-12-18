import { describe, expect, it } from "vitest";
import {
  PRESET_NAMES,
  answerHeadline,
  buildDecisionMetadata,
  getPreset,
  parseQuestions,
  resolveQuestions,
  summarizePrediction,
} from "./decision.js";
import type { LayaPrediction } from "./types.js";

const PREDICTION: LayaPrediction = {
  model: "english",
  routing: { model: "english" },
  answers: {
    department: {
      choice: "billing",
      probabilities: { billing: 0.91, technical: 0.04, other: 0.05 },
      answer_confidence: 0.91,
      prediction_set: ["billing"],
      abstain: false,
      route: "auto",
    },
    urgency: {
      score: 2,
      answer_confidence: 0.7,
      prediction_set: ["1", "2"],
      route: "review",
    },
    churn_risk: {
      noul: 0.88,
      answer_confidence: 0.88,
      route: "auto",
      abstain: true,
    },
  },
};

describe("question parsing", () => {
  it("parses a JSON string of questions", () => {
    const questions = parseQuestions(
      JSON.stringify({
        dept: {
          type: "choice",
          instructions: "which?",
          criteria: { billing: "refunds", tech: "bugs" },
        },
        urgency: {
          type: "score",
          instructions: "how urgent?",
          criteria: ["low", "high"],
        },
        churn: { type: "noul", instructions: "does it threaten to cancel?" },
      }),
    );
    expect(questions["dept"]!.type).toBe("choice");
    expect(questions["urgency"]!.type).toBe("score");
    expect(questions["churn"]!.type).toBe("noul");
  });

  it("accepts an object input as well as a JSON string", () => {
    const questions = parseQuestions({
      d: { type: "noul", instructions: "yes?" },
    });
    expect(Object.keys(questions)).toEqual(["d"]);
  });

  it("rejects an unknown question type with a readable message", () => {
    expect(() =>
      parseQuestions({ d: { type: "ranking", instructions: "x" } }),
    ).toThrow(/unknown type "ranking"/);
  });

  it("rejects a choice question with no criteria", () => {
    expect(() =>
      parseQuestions({ d: { type: "choice", instructions: "x" } }),
    ).toThrow(/needs "criteria"/);
  });

  it("rejects invalid JSON", () => {
    expect(() => parseQuestions("{nope")).toThrow(/not valid JSON/);
  });

  it("rejects an empty question set", () => {
    expect(() => parseQuestions("{}")).toThrow(/at least one question/);
  });
});

describe("resolveQuestions", () => {
  it("returns the preset alone", () => {
    const questions = resolveQuestions({ preset: "triage" });
    expect(Object.keys(questions)).toContain("department");
  });

  it("merges explicit questions over a preset", () => {
    const questions = resolveQuestions({
      preset: "guard",
      questions: {
        extra: { type: "noul", instructions: "is this off topic?" },
      },
    });
    expect(questions["unsafe"]).toBeDefined();
    expect(questions["extra"]).toBeDefined();
  });

  it("rejects an unknown preset", () => {
    expect(() => resolveQuestions({ preset: "nope" })).toThrow(
      /Unknown preset/,
    );
  });

  it("requires either a preset or questions", () => {
    expect(() => resolveQuestions({})).toThrow(/Provide either/);
  });

  it("exposes every documented preset", () => {
    for (const name of PRESET_NAMES) {
      expect(getPreset(name)).toBeDefined();
    }
  });
});

describe("answer formatting", () => {
  it("headlines each answer type", () => {
    expect(answerHeadline("d", { choice: "billing" })).toBe("d=billing");
    expect(answerHeadline("u", { score: 2 })).toBe("u=2");
    expect(answerHeadline("c", { noul: 0.88 })).toBe("c=yes");
    expect(answerHeadline("c", { noul: 0.12 })).toBe("c=no");
  });

  it("summarizes a prediction for the model", () => {
    const summary = summarizePrediction(
      PREDICTION,
      resolveQuestions({ preset: "triage" }),
    );
    expect(summary).toContain("department=billing");
    expect(summary).toContain("p=0.910");
    expect(summary).toContain("ambiguous={1, 2}");
    expect(summary).toContain("route=review");
    expect(summary).toContain("abstain");
    expect(summary).toContain("model=english");
  });

  it("builds declarative chat metadata", () => {
    const metadata = buildDecisionMetadata(
      PREDICTION,
      resolveQuestions({ preset: "triage" }),
    );
    expect(
      typeof metadata.title === "string" ? metadata.title : metadata.title.en,
    ).toContain("3 question(s)");
    expect(
      metadata.fields.find((f) => f.label === "department")?.value,
    ).toContain("billing 91%");
    expect(metadata.badges.some((b) => b.label === "urgency: review")).toBe(
      true,
    );
    expect(metadata.badges.some((b) => b.label === "churn_risk: abstain")).toBe(
      true,
    );
    expect(metadata.badges.some((b) => b.label === "english")).toBe(true);
  });
});
