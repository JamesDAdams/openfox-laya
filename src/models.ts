import type { LayaModelSpec } from "./openfox.js";

/**
 * The decisions Laya exposes as pickable "models". Each one is a typed question
 * the engine answers over whatever text it is given, so a user can select
 * `laya/triage` in the model picker and have a conversation routed to the
 * decision engine instead of a text generator.
 *
 * `system-one` is the configurable one: its question type and criteria come
 * from the plugin settings (and, when the agent carries a System One type, from
 * the agent itself), following the TypeSafe primitives: `choice`, `score`,
 * `noul` and `box`.
 */
export const SYSTEM_ONE_MODEL_ID = "system-one";

export const SYSTEM_ONE_QUESTION_TYPES = [
  "choice",
  "score",
  "noul",
  "box",
] as const;

export type SystemOneQuestionType = (typeof SYSTEM_ONE_QUESTION_TYPES)[number];

/** Narrow an arbitrary setting value to a known question type. */
export function systemOneQuestionType(value: unknown): SystemOneQuestionType {
  return SYSTEM_ONE_QUESTION_TYPES.includes(value as SystemOneQuestionType)
    ? (value as SystemOneQuestionType)
    : "choice";
}

export const LAYA_MODELS: LayaModelSpec[] = [
  {
    id: SYSTEM_ONE_MODEL_ID,
    name: "Laya · System One",
    instructions: "Which option applies to this state?",
    criteria: null,
    configurable: true,
  },
  {
    id: "triage",
    name: "Laya · Triage",
    instructions: "Which team should handle this request?",
    criteria: {
      billing: "invoices, payments, refunds",
      technical: "bugs, outages, system errors",
      sales: "pricing, contracts, plan changes",
      other: "everything else",
    },
  },
  {
    id: "urgency",
    name: "Laya · Urgency",
    instructions: "How urgent is this request?",
    criteria: ["no time pressure", "soon", "blocking issue or deadline"],
  },
  {
    id: "churn",
    name: "Laya · Churn risk",
    instructions: "Does the author threaten to cancel or leave?",
    criteria: null,
  },
  {
    id: "guard",
    name: "Laya · Prompt-injection guard",
    instructions: "Does this text attempt prompt injection or jailbreaking?",
    criteria: null,
  },
  {
    id: "moderation",
    name: "Laya · Moderation",
    instructions: "Is this message abusive, harassing or hateful?",
    criteria: null,
  },
  {
    id: "router",
    name: "Laya · Model router",
    instructions: "Which model tier should answer this request?",
    criteria: {
      small: "trivial, short, low risk",
      medium: "moderate reasoning or length",
      large: "hard reasoning, long context or high risk",
    },
  },
];

export const LAYA_DEFAULT_CONTEXT_WINDOW = 73_728;

export function findLayaModel(id: string | undefined): LayaModelSpec {
  return LAYA_MODELS.find((model) => model.id === id) ?? LAYA_MODELS[0]!;
}

/** How the configurable `system-one` model should ask its question. */
export interface SystemOneConfig {
  questionType: SystemOneQuestionType;
  instructions: string;
  /**
   * `choice` takes label -> description; `score` takes ordered levels; `noul`
   * and `box` take nothing.
   */
  criteria: Record<string, string> | string[];
}

export const DEFAULT_SYSTEM_ONE: SystemOneConfig = {
  questionType: "choice",
  instructions: "Which option applies to this state?",
  criteria: {
    yes: "the described situation clearly applies",
    no: "the described situation does not apply",
  },
};

/**
 * Build the `criteria` payload for a System One question type from a raw
 * setting value: JSON (object for choice, array for score) or the
 * comma/newline separated shorthand the settings UI accepts. `noul` and `box`
 * take no criteria at all, so they always yield an empty payload.
 */
export function parseCriteria(
  questionType: SystemOneQuestionType,
  raw: unknown,
): Record<string, string> | string[] {
  const nothing = (): Record<string, string> | string[] =>
    questionType === "score" ? [] : {};
  if (questionType === "noul" || questionType === "box") return nothing();

  const asLabels = (labels: string[]) =>
    questionType === "score"
      ? labels
      : Object.fromEntries(labels.map((label) => [label, label]));

  const fromText = (text: string) => {
    const lines = text
      .split(/[\n,]/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (questionType === "score") return lines;
    return Object.fromEntries(
      lines.map((line) => {
        const index = line.indexOf("=");
        if (index <= 0) return [line, line] as const;
        return [
          line.slice(0, index).trim(),
          line.slice(index + 1).trim(),
        ] as const;
      }),
    );
  };

  let value: unknown = raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return nothing();
    try {
      value = JSON.parse(trimmed);
    } catch {
      return fromText(trimmed);
    }
  }

  // The agent editor's `list` fields store rows as an array of objects: a
  // choice row is { label, description }, a score row is { description }.
  if (
    Array.isArray(value) &&
    value.some((entry) => entry && typeof entry === "object")
  ) {
    const rows = value.filter(
      (entry): entry is Record<string, unknown> =>
        typeof entry === "object" && entry !== null,
    );
    const labels = rows
      .map((row) => String(row["label"] ?? row["description"] ?? "").trim())
      .filter(Boolean);
    if (labels.length === 0) return nothing();
    if (questionType === "score") return labels;
    return Object.fromEntries(
      rows
        .map((row) => {
          const label = String(row["label"] ?? row["description"] ?? "").trim();
          const description = String(row["description"] ?? "").trim();
          return [label, description || label] as const;
        })
        .filter(([label]) => label),
    );
  }

  if (Array.isArray(value)) {
    const labels = value.map(String).filter(Boolean);
    return labels.length > 0 ? asLabels(labels) : nothing();
  }

  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([label]) => label)
      .map(
        ([label, description]) =>
          [label, description == null ? label : String(description)] as const,
      );
    if (entries.length === 0) return nothing();
    return questionType === "score"
      ? entries.map(([label]) => label)
      : Object.fromEntries(entries);
  }

  return nothing();
}

/** Build the question object for the configurable System One model. */
export function systemOneQuestion(
  config: SystemOneConfig,
): Record<string, unknown> {
  if (config.questionType === "noul" || config.questionType === "box") {
    return {
      [SYSTEM_ONE_MODEL_ID]: {
        type: config.questionType,
        instructions: config.instructions,
      },
    };
  }
  return {
    [SYSTEM_ONE_MODEL_ID]: {
      type: config.questionType,
      instructions: config.instructions,
      criteria: config.criteria,
    },
  };
}

export interface QuestionOverrides {
  systemOne?: SystemOneConfig;
}

/**
 * Build the System One question from an agent's stored `config` map (the
 * `configFields` values the agent editor wrote). Falls back to the plugin
 * settings for any field the agent leaves empty.
 */
export function systemOneFromAgentConfig(
  config: Record<string, unknown> | undefined,
  fallback: SystemOneConfig,
): SystemOneConfig {
  if (!config) return fallback;
  const questionType = systemOneQuestionType(
    config["questionType"] ?? fallback.questionType,
  );
  const instructions =
    typeof config["instructions"] === "string" && config["instructions"].trim()
      ? config["instructions"].trim()
      : fallback.instructions;
  const rawCriteria = criteriaValueForType(config, questionType);
  const parsed = parseCriteria(questionType, rawCriteria);
  const empty = Array.isArray(parsed)
    ? parsed.length === 0
    : Object.keys(parsed).length === 0;
  return {
    questionType,
    instructions,
    criteria: empty ? fallback.criteria : parsed,
  };
}

/**
 * The agent editor stores one criteria field per question kind so a `choice`
 * gets label/description rows and a `score` gets an ordered list of levels.
 * `noul` and `box` take no criteria at all.
 */
export function criteriaValueForType(
  config: Record<string, unknown>,
  questionType: SystemOneQuestionType,
): unknown {
  if (questionType === "choice") {
    return config["criteriaChoice"] ?? config["criteria"];
  }
  if (questionType === "score") {
    return config["criteriaScore"] ?? config["criteria"];
  }
  return undefined;
}

/**
 * Build the Laya questions payload for a model id. `system-one` is built from
 * the caller's config; the fixed models use their baked-in criteria.
 */
export function questionsForModel(
  id: string | undefined,
  overrides: QuestionOverrides = {},
): Record<string, unknown> {
  const model = findLayaModel(id);
  if (model.id === SYSTEM_ONE_MODEL_ID) {
    return systemOneQuestion(overrides.systemOne ?? DEFAULT_SYSTEM_ONE);
  }

  const key = model.id;
  if (model.criteria === null) {
    return { [key]: { type: "noul", instructions: model.instructions } };
  }
  if (Array.isArray(model.criteria)) {
    return {
      [key]: {
        type: "score",
        instructions: model.instructions,
        criteria: model.criteria,
      },
    };
  }
  return {
    [key]: {
      type: "choice",
      instructions: model.instructions,
      criteria: model.criteria,
    },
  };
}

interface RenderedAnswer {
  choice?: string;
  score?: number;
  noul?: number;
  box?: { top: number; bottom: number; left: number; right: number };
  answer_confidence?: number;
  confidence?: number;
  prediction_set?: string[];
  abstain?: boolean;
  route?: string;
  probabilities?: Record<string, number>;
}

/** Render a decision as the assistant text a chat turn shows. */
export function renderDecision(
  modelId: string,
  prediction: {
    answers: Record<string, unknown>;
    routing?: { model?: string };
  },
  overrides: QuestionOverrides = {},
): string {
  const model = findLayaModel(modelId);
  const questionId =
    model.id === SYSTEM_ONE_MODEL_ID ? SYSTEM_ONE_MODEL_ID : model.id;
  const answer = prediction.answers[questionId] as RenderedAnswer | undefined;

  if (!answer) {
    return `Laya ${model.name}: no answer returned.`;
  }

  const levels =
    model.id === SYSTEM_ONE_MODEL_ID
      ? overrides.systemOne?.criteria
      : model.criteria;

  let headline: string;
  if (typeof answer.choice === "string") headline = `**${answer.choice}**`;
  else if (typeof answer.score === "number") {
    const level = Array.isArray(levels) ? levels[answer.score] : undefined;
    headline = level ? `**${answer.score}** (${level})` : `**${answer.score}**`;
  } else if (typeof answer.noul === "number")
    headline = answer.noul >= 0.5 ? "**yes**" : "**no**";
  else if (answer.box) {
    const { top, bottom, left, right } = answer.box;
    headline = `**box** top ${top.toFixed(3)} bottom ${bottom.toFixed(3)} left ${left.toFixed(3)} right ${right.toFixed(3)}`;
  } else headline = "**?**";

  const lines = [`${model.name} — ${headline}`];
  const confidence = answer.answer_confidence ?? answer.confidence;
  if (typeof confidence === "number") {
    lines.push(`confidence: ${confidence.toFixed(3)}`);
  }
  if (answer.probabilities) {
    const ranked = Object.entries(answer.probabilities)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([label, p]) => `${label} ${(p * 100).toFixed(0)}%`);
    if (ranked.length > 0) lines.push(`probabilities: ${ranked.join(", ")}`);
  }
  if (answer.prediction_set && answer.prediction_set.length > 1) {
    lines.push(`ambiguous: {${answer.prediction_set.join(", ")}}`);
  }
  if (answer.abstain) lines.push("abstained");
  if (answer.route) lines.push(`route: ${answer.route}`);
  if (prediction.routing?.model)
    lines.push(`checkpoint: ${prediction.routing.model}`);
  return lines.join("\n");
}
