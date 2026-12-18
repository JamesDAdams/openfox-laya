import { PRESET_NAMES } from "./decision.js";
import { parseState, runDecision } from "./run.js";
import type { LayaClient } from "./client.js";
import type { PluginTool, PluginToolResult } from "./openfox.js";

export interface LayaToolOptions {
  getClient: () => Promise<LayaClient>;
  /** Settings gate for a given project: false means the tool is hidden. */
  isAllowed: (context?: {
    sessionId?: string;
    projectId?: string;
    workdir?: string;
  }) => boolean;
  minConfidence?: (context?: { projectId?: string }) => number | undefined;
  timeoutMs?: (context?: { projectId?: string }) => number | undefined;
}

export const LAYA_TOOL_NAME = "laya_decide";

export function buildLayaTool(options: LayaToolOptions): PluginTool {
  return {
    name: LAYA_TOOL_NAME,
    description:
      "Make a fast, calibrated typed decision over any text with the Laya decision engine. " +
      "Returns one answer per question: a choice label, an ordinal score, or the probability that a yes/no statement holds — " +
      "each with probabilities, a conformal prediction set, an abstain flag and an auto/review route. " +
      "Use it when you need a cheap, calibrated classification instead of generating text. " +
      `Optionally pass "preset" (${PRESET_NAMES.join(", ")}) instead of "questions".`,
    parameters: {
      type: "object",
      properties: {
        state: {
          type: "string",
          description:
            "The text (or JSON document, serialized) Laya must read. Supports conversation transcripts.",
        },
        questions: {
          type: "string",
          description:
            'JSON object mapping a question id to { "type": "choice"|"score"|"noul", "instructions": string, "criteria": ... }. ' +
            "choice takes a label->description object or a label array; score takes an ordered level array; noul takes nothing else.",
        },
        preset: {
          type: "string",
          enum: PRESET_NAMES,
          description:
            'Ready-made question set, usable alone or merged with "questions".',
        },
        model: {
          type: "string",
          description:
            "Pin a checkpoint: english, multilingual or typed-decisions. Omit to let Laya route by language.",
        },
      },
      required: ["state"],
    },
    available(context): boolean {
      return options.isAllowed(context);
    },
    async execute(args, context): Promise<PluginToolResult> {
      const availability = {
        ...(context.sessionId ? { sessionId: context.sessionId } : {}),
        ...(context.projectId ? { projectId: context.projectId } : {}),
      };
      if (!options.isAllowed(availability)) {
        return {
          success: false,
          error:
            'Laya is disabled for AI calls. Enable "Let the AI call Laya" in the Laya plugin settings (globally or for this project) to use this tool.',
        };
      }
      try {
        const state = parseState(args["state"]);
        const client = await options.getClient();
        const result = await runDecision({
          client,
          state,
          ...(typeof args["preset"] === "string"
            ? { preset: args["preset"] }
            : {}),
          ...(args["questions"] !== undefined
            ? { questions: args["questions"] }
            : {}),
          ...(typeof args["model"] === "string"
            ? { model: args["model"] }
            : {}),
          ...(options.minConfidence?.({
            ...(context.projectId ? { projectId: context.projectId } : {}),
          }) !== undefined
            ? {
                minConfidence: options.minConfidence({
                  ...(context.projectId
                    ? { projectId: context.projectId }
                    : {}),
                }),
              }
            : {}),
          ...(options.timeoutMs?.({
            ...(context.projectId ? { projectId: context.projectId } : {}),
          }) !== undefined
            ? {
                timeoutMs: options.timeoutMs({
                  ...(context.projectId
                    ? { projectId: context.projectId }
                    : {}),
                }),
              }
            : {}),
          ...(context.signal ? { signal: context.signal } : {}),
        });
        return {
          success: true,
          output: result.summary,
          metadata: result.metadata,
        };
      } catch (error) {
        return {
          success: false,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    },
  };
}
