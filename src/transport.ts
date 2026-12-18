import type {
  LLMCompletionRequest,
  LLMCompletionResponse,
  LLMStreamEvent,
  ModelConfig,
  ProviderRequestContext,
  ProviderTransportAdapter,
} from "./openfox.js";
import type { LayaClient } from "./client.js";
import {
  LAYA_DEFAULT_CONTEXT_WINDOW,
  LAYA_MODELS,
  questionsForModel,
  renderDecision,
  systemOneFromAgentConfig,
  type QuestionOverrides,
} from "./models.js";
import type { LayaQuestions, LayaState } from "./types.js";

export interface LayaTransportOptions {
  getClient: () => Promise<LayaClient>;
  /** Optional abstention gate forwarded as `min_confidence`. */
  minConfidence?: () => number | undefined;
  timeoutMs?: () => number | undefined;
  /** Question the configurable `system-one` model asks. */
  systemOne?: () => QuestionOverrides["systemOne"];
}

export const LAYA_TRANSPORT_ID = "laya-transport";

/** Turn the chat history into the single text document Laya decides on. */
export function stateFromMessages(request: LLMCompletionRequest): string {
  const parts: string[] = [];
  for (const message of request.messages) {
    if (message.role === "system") continue;
    if (!message.content?.trim()) continue;
    // Only the user's own text matters for a decision; assistant turns would
    // let the model's previous answer bias the classification.
    if (message.role === "user") parts.push(message.content.trim());
  }
  return parts.join("\n\n");
}

/**
 * Provider transport that exposes Laya as selectable models.
 *
 * Picking `laya/<decision>` in the model picker routes the turn to the decision
 * engine: the user's text is classified by that decision and the answer is
 * streamed back as assistant text. Laya never generates prose, so a chat turn
 * here is one calibrated answer, not a conversation.
 */
export function createLayaTransport(
  options: LayaTransportOptions,
): ProviderTransportAdapter {
  const availableModels: ModelConfig[] = LAYA_MODELS.map((model) => ({
    id: model.id,
    name: model.name,
    contextWindow: model.contextWindow ?? LAYA_DEFAULT_CONTEXT_WINDOW,
    source: "backend",
  }));

  async function decide(
    request: LLMCompletionRequest,
    context: ProviderRequestContext,
  ): Promise<LLMCompletionResponse> {
    const modelId = context.catalogModel ?? context.model ?? LAYA_MODELS[0]!.id;
    const state = stateFromMessages(request);
    const client = await options.getClient();
    const minConfidence = options.minConfidence?.();
    const timeoutMs = options.timeoutMs?.();
    const systemOne = options.systemOne?.();
    // An agent carrying a System One type stores its question in `config`, which
    // wins over the plugin-wide setting.
    const resolvedSystemOne =
      systemOne !== undefined
        ? systemOneFromAgentConfig(context.agentConfig, systemOne)
        : undefined;
    const overrides: QuestionOverrides = resolvedSystemOne
      ? { systemOne: resolvedSystemOne }
      : {};
    const prediction = await client.predict(
      state as LayaState,
      questionsForModel(modelId, overrides) as LayaQuestions,
      {
        ...(minConfidence !== undefined ? { minConfidence } : {}),
        ...(timeoutMs !== undefined ? { timeoutMs } : {}),
        ...(request.signal ? { signal: request.signal } : {}),
      },
    );

    const content = renderDecision(modelId, prediction, overrides);
    const usage = prediction.usage ?? {};
    return {
      id: `laya-${Date.now()}`,
      content,
      finishReason: "stop",
      usage: {
        ...(typeof usage.input_tokens === "number"
          ? { inputTokens: usage.input_tokens }
          : {}),
        ...(typeof usage.output_tokens === "number"
          ? { outputTokens: usage.output_tokens }
          : {}),
      },
    };
  }

  return {
    id: LAYA_TRANSPORT_ID,
    async listModels(): Promise<ModelConfig[]> {
      return availableModels;
    },
    async complete(request, context): Promise<LLMCompletionResponse> {
      return decide(request, context);
    },
    async *stream(request, context): AsyncIterable<LLMStreamEvent> {
      try {
        const response = await decide(request, context);
        // One answer, streamed as a single delta: Laya computes the whole
        // decision in one forward pass, there is nothing to stream gradually.
        yield { type: "text_delta", content: response.content };
        yield { type: "done", response };
      } catch (error) {
        yield {
          type: "error",
          error: error instanceof Error ? error.message : String(error),
        };
      }
    },
  };
}
