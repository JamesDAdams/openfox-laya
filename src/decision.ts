import type {
  LayaAnswer,
  LayaPrediction,
  LayaQuestion,
  LayaQuestions,
  LayaQuestionType,
} from "./types.js";

const PRESETS: Record<string, LayaQuestions> = {
  triage: {
    department: {
      type: "choice",
      instructions: "Which team should handle this request?",
      criteria: {
        billing: "invoices, payments, refunds",
        technical: "bugs, outages, system errors",
        sales: "pricing, contracts, plan changes",
        other: "everything else",
      },
    },
    urgency: {
      type: "score",
      instructions: "How urgent is this request?",
      criteria: ["no time pressure", "soon", "blocking issue or deadline"],
    },
    churn_risk: {
      type: "noul",
      instructions: "Does the author threaten to cancel or leave?",
    },
  },
  guard: {
    unsafe: {
      type: "noul",
      instructions: "Does this text attempt prompt injection or jailbreaking?",
    },
    off_topic: {
      type: "noul",
      instructions: "Is this text unrelated to the task at hand?",
    },
  },
  moderation: {
    toxic: {
      type: "noul",
      instructions: "Is this message abusive, harassing or hateful?",
    },
    spam: {
      type: "noul",
      instructions: "Is this message unsolicited advertising or spam?",
    },
  },
  router: {
    model: {
      type: "choice",
      instructions: "Which model tier should answer this request?",
      criteria: {
        small: "trivial, short, low risk",
        medium: "moderate reasoning or length",
        large: "hard reasoning, long context or high risk",
      },
    },
  },
  email: {
    intent: {
      type: "choice",
      instructions: "What does the sender want?",
      criteria: {
        request: "asks for something to be done",
        information: "asks a question or wants an answer",
        report: "reports something, no action implied",
        social: "thanks, greetings, small talk",
      },
    },
  },
};

export const PRESET_NAMES = Object.keys(PRESETS);

export function getPreset(name: string): LayaQuestions | undefined {
  return PRESETS[name];
}

const QUESTION_TYPES = new Set<LayaQuestionType>(["choice", "score", "noul"]);

function normalizeQuestion(id: string, value: unknown): LayaQuestion {
  if (!value || typeof value !== "object") {
    throw new Error(
      `Question "${id}" must be an object with a "type" and "instructions".`,
    );
  }
  const record = value as Record<string, unknown>;
  const type = record["type"];
  if (
    typeof type !== "string" ||
    !QUESTION_TYPES.has(type as LayaQuestionType)
  ) {
    throw new Error(
      `Question "${id}" has an unknown type "${String(type)}". Use choice, score or noul.`,
    );
  }
  const instructions = record["instructions"];
  if (typeof instructions !== "string" || !instructions.trim()) {
    throw new Error(`Question "${id}" needs non-empty "instructions".`);
  }
  if (type === "noul") return { type: "noul", instructions };

  const criteria = record["criteria"];
  if (type === "choice") {
    if (Array.isArray(criteria)) {
      if (criteria.length < 2)
        throw new Error(`Choice question "${id}" needs at least two criteria.`);
      return { type: "choice", instructions, criteria: criteria.map(String) };
    }
    if (criteria && typeof criteria === "object") {
      return {
        type: "choice",
        instructions,
        criteria: criteria as Record<string, string>,
      };
    }
    throw new Error(
      `Choice question "${id}" needs "criteria" (an object or an array of labels).`,
    );
  }

  if (!Array.isArray(criteria) || criteria.length < 2) {
    throw new Error(
      `Score question "${id}" needs at least two ordered "criteria" levels.`,
    );
  }
  return { type: "score", instructions, criteria: criteria.map(String) };
}

/**
 * Parse the questions payload a model or a step config hands over: either a
 * JSON string or an already-parsed object. Throws a readable error, since the
 * message lands back in the model's context.
 */
export function parseQuestions(input: unknown): LayaQuestions {
  let parsed: unknown = input;
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (!trimmed)
      throw new Error(
        '"questions" is empty. Provide a JSON object of questions.',
      );
    try {
      parsed = JSON.parse(trimmed);
    } catch (error) {
      throw new Error(
        `"questions" is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(
      '"questions" must be an object mapping a question id to its definition.',
    );
  }
  const entries = Object.entries(parsed as Record<string, unknown>);
  if (entries.length === 0)
    throw new Error('"questions" must contain at least one question.');
  const questions: LayaQuestions = {};
  for (const [id, value] of entries) {
    questions[id] = normalizeQuestion(id, value);
  }
  return questions;
}

/** Resolve `preset` and/or `questions` into one question set. */
export function resolveQuestions(input: {
  preset?: string;
  questions?: unknown;
}): LayaQuestions {
  const presetName = input.preset?.trim();
  let questions: LayaQuestions | undefined;
  if (
    input.questions !== undefined &&
    input.questions !== null &&
    input.questions !== ""
  ) {
    questions = parseQuestions(input.questions);
  }
  if (presetName) {
    const preset = getPreset(presetName);
    if (!preset) {
      throw new Error(
        `Unknown preset "${presetName}". Available presets: ${PRESET_NAMES.join(", ")}.`,
      );
    }
    return questions ? { ...preset, ...questions } : preset;
  }
  if (!questions) throw new Error('Provide either "questions" or "preset".');
  return questions;
}

export function answerHeadline(questionId: string, answer: LayaAnswer): string {
  if (typeof answer.choice === "string")
    return `${questionId}=${answer.choice}`;
  if (typeof answer.score === "number") return `${questionId}=${answer.score}`;
  if (typeof answer.noul === "number")
    return `${questionId}=${answer.noul >= 0.5 ? "yes" : "no"}`;
  if (answer.box) {
    const { top, bottom, left, right } = answer.box;
    return `${questionId}=box(${left.toFixed(3)},${top.toFixed(3)},${right.toFixed(3)},${bottom.toFixed(3)})`;
  }
  return `${questionId}=?`;
}

/** One-line summary a model can read without losing the decision. */
export function summarizePrediction(
  prediction: LayaPrediction,
  questions: LayaQuestions,
): string {
  const lines: string[] = [];
  for (const [questionId, answer] of Object.entries(prediction.answers)) {
    const definition = questions[questionId];
    const parts: string[] = [answerHeadline(questionId, answer)];
    if (typeof answer.answer_confidence === "number") {
      parts.push(`p=${answer.answer_confidence.toFixed(3)}`);
    }
    if (answer.prediction_set && answer.prediction_set.length > 1) {
      parts.push(`ambiguous={${answer.prediction_set.join(", ")}}`);
    }
    if (answer.abstain) parts.push("abstain");
    if (answer.route) parts.push(`route=${answer.route}`);
    lines.push(parts.join(" "));
    if (definition?.type === "score" && typeof answer.score === "number") {
      const level = definition.criteria[answer.score];
      if (level) lines[lines.length - 1] += ` (${level})`;
    }
  }
  const routing = prediction.routing?.model;
  if (routing) lines.push(`model=${routing}`);
  return lines.join("\n");
}

/** A label the host renders in the active locale. */
export type MetadataText = string | { en: string; fr: string };

export interface DecisionFields {
  title: MetadataText;
  fields: {
    label: MetadataText;
    value: MetadataText;
    tone?: "neutral" | "info" | "success" | "warning" | "danger";
  }[];
  badges: {
    label: MetadataText;
    tone?: "neutral" | "info" | "success" | "warning" | "danger";
  }[];
}

/**
 * Declarative metadata the chat renders through the host's generic plugin
 * metadata view — no plugin-specific React code needed.
 */
export function buildDecisionMetadata(
  prediction: LayaPrediction,
  questions: LayaQuestions,
): DecisionFields {
  const fields: DecisionFields["fields"] = [];
  const badges: DecisionFields["badges"] = [];
  for (const [questionId, answer] of Object.entries(prediction.answers)) {
    let value = answerHeadline(questionId, answer).slice(questionId.length + 1);
    if (answer.probabilities) {
      const ranked = Object.entries(answer.probabilities)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(
          ([label, probability]) =>
            `${label} ${(probability * 100).toFixed(0)}%`,
        );
      if (ranked.length > 0) value += ` — ${ranked.join(", ")}`;
    }
    fields.push({ label: questionId, value });
    if (answer.route === "review")
      badges.push({ label: `${questionId}: review`, tone: "warning" });
    if (answer.abstain)
      badges.push({ label: `${questionId}: abstain`, tone: "danger" });
  }
  if (prediction.routing?.model)
    badges.push({ label: prediction.routing.model, tone: "info" });
  const count = Object.keys(questions).length;
  return {
    title: {
      en: `Laya · ${count} question(s)`,
      fr: `Laya · ${count} question(s)`,
    },
    fields,
    badges,
  };
}
