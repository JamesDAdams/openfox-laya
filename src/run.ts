import {
  buildDecisionMetadata,
  resolveQuestions,
  summarizePrediction,
} from "./decision.js";
import type { LayaClient } from "./client.js";
import type { LayaQuestion, LayaQuestions, LayaState } from "./types.js";

export interface RunDecisionInput {
  client: LayaClient;
  state: LayaState;
  preset?: string;
  questions?: unknown;
  model?: string;
  minConfidence?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface RunDecisionOutput {
  questions: LayaQuestions;
  summary: string;
  prediction: Awaited<ReturnType<LayaClient["predict"]>>;
  metadata: Record<string, unknown>;
}

/**
 * One decision end to end: resolve the question set, call laya-serve, and build
 * both the model-facing summary and the declarative chat metadata. Shared by the
 * `laya_decide` tool, the workflow step and the chat action so all three agree.
 */
export async function runDecision(
  input: RunDecisionInput,
): Promise<RunDecisionOutput> {
  const questions = resolveQuestions({
    preset: input.preset,
    questions: input.questions,
  });
  const prediction = await input.client.predict(input.state, questions, {
    ...(input.model ? { model: input.model } : {}),
    ...(input.minConfidence !== undefined
      ? { minConfidence: input.minConfidence }
      : {}),
    ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
    ...(input.signal ? { signal: input.signal } : {}),
  });
  const summary = summarizePrediction(prediction, questions);
  const decision = buildDecisionMetadata(prediction, questions);
  return {
    questions,
    summary,
    prediction,
    metadata: { pluginMetadata: decision },
  };
}

/** Normalize the agent-facing `state` argument into what laya-serve accepts. */
export function parseState(input: unknown): LayaState {
  if (input === undefined || input === null) {
    throw new Error(
      '"state" is required: the text (or JSON document) Laya must decide on.',
    );
  }
  if (typeof input === "string") return input;
  if (typeof input === "object")
    return input as Record<string, unknown> | Array<unknown>;
  throw new Error('"state" must be a string or a JSON object.');
}

export function questionTypes(
  questions: LayaQuestions,
): Record<string, LayaQuestion["type"]> {
  const types: Record<string, LayaQuestion["type"]> = {};
  for (const [id, question] of Object.entries(questions))
    types[id] = question.type;
  return types;
}
