import { PRESET_NAMES } from "./decision.js";
import { parseState, runDecision } from "./run.js";
import type { LayaClient } from "./client.js";
import type { PluginWorkflowStepType } from "./openfox.js";

export interface LayaStepTypeOptions {
  getClient: () => Promise<LayaClient>;
  minConfidence?: () => number | undefined;
  timeoutMs?: () => number | undefined;
}

export const LAYA_STEP_TYPE_ID = "laya_decision";

/**
 * Workflow step type contributed to the core through
 * `registry.registerWorkflowStepType`. The `result` label is what
 * `step_result` transitions branch on: `auto` when every answer can be acted
 * on, `review` when Laya abstains or its prediction set holds several options.
 */
export function buildLayaStepType(
  options: LayaStepTypeOptions,
): PluginWorkflowStepType {
  return {
    id: LAYA_STEP_TYPE_ID,
    label: { en: "Laya decision", fr: "Décision Laya" },
    description: {
      en: "Decide a typed choice, score or yes/no over the step input with the Laya decision engine.",
      fr: "Décide un choix typé, un score ou un oui/non sur l’entrée de l’étape avec le moteur de décision Laya.",
    },
    color: "#6366f1",
    // The labels the editor offers for `step_result` transitions.
    results: ["auto", "review", "failed"],
    parameters: [
      {
        key: "state",
        label: { en: "State", fr: "État" },
        type: "textarea",
        description: {
          en: "Text or JSON Laya decides on. Supports template variables.",
          fr: "Texte ou JSON sur lequel Laya décide. Supporte les variables de template.",
        },
        templateVariables: [
          "previousStepOutput",
          "stepOutput.stdout",
          "stepOutput.content",
          "modifiedFiles",
          "criteriaList",
          "reason",
          "workdir",
        ],
        required: true,
      },
      {
        key: "preset",
        label: { en: "Preset", fr: "Preset" },
        type: "select",
        description: {
          en: "Ready-made question set. Leave empty to use the JSON questions below.",
          fr: "Jeu de questions prêt à l’emploi. Laisser vide pour utiliser les questions JSON ci-dessous.",
        },
        options: [
          { value: "", label: { en: "— none —", fr: "— aucun —" } },
          ...PRESET_NAMES.map((name) => ({
            value: name,
            label: { en: name, fr: name },
          })),
        ],
      },
      {
        key: "questions",
        label: { en: "Questions (JSON)", fr: "Questions (JSON)" },
        type: "textarea",
        description: {
          en: "Question set as JSON: { id: { type, instructions, criteria } }. Merges over the preset.",
          fr: "Jeu de questions en JSON : { id: { type, instructions, criteria } }. Fusionne par-dessus le preset.",
        },
      },
      {
        key: "model",
        label: { en: "Checkpoint", fr: "Checkpoint" },
        type: "select",
        description: {
          en: "Pin a checkpoint. Auto lets Laya route by language and script.",
          fr: "Force un checkpoint. Auto laisse Laya router selon la langue et l’écriture.",
        },
        options: [
          { value: "", label: { en: "Auto", fr: "Auto" } },
          { value: "english", label: { en: "English", fr: "Anglais" } },
          {
            value: "multilingual",
            label: { en: "Multilingual", fr: "Multilingue" },
          },
          {
            value: "typed-decisions",
            label: { en: "Typed decisions", fr: "Décisions typées" },
          },
        ],
      },
    ],
    async execute(context) {
      const config = context.config;
      const state = parseState(config["state"]);
      const client = await options.getClient();
      const result = await runDecision({
        client,
        state,
        ...(typeof config["preset"] === "string" && config["preset"]
          ? { preset: config["preset"] }
          : {}),
        ...(config["questions"] !== undefined && config["questions"] !== ""
          ? { questions: config["questions"] }
          : {}),
        ...(typeof config["model"] === "string" && config["model"]
          ? { model: config["model"] }
          : {}),
        ...(options.minConfidence?.() !== undefined
          ? { minConfidence: options.minConfidence() }
          : {}),
        ...(options.timeoutMs?.() !== undefined
          ? { timeoutMs: options.timeoutMs() }
          : {}),
        ...(context.signal ? { signal: context.signal } : {}),
      });

      const answers = Object.entries(result.prediction.answers);
      const needsReview = answers.some(
        ([, answer]) => answer.route === "review" || answer.abstain === true,
      );
      const output: Record<string, string> = {
        summary: result.summary,
        route: needsReview ? "review" : "auto",
      };
      for (const [questionId, answer] of answers) {
        if (typeof answer.choice === "string")
          output[questionId] = answer.choice;
        else if (typeof answer.score === "number")
          output[questionId] = String(answer.score);
        else if (typeof answer.noul === "number")
          output[questionId] = String(answer.noul);
        else if (answer.box)
          output[questionId] = [
            answer.box.left,
            answer.box.top,
            answer.box.right,
            answer.box.bottom,
          ]
            .map((edge) => edge.toFixed(3))
            .join(",");
        if (typeof answer.answer_confidence === "number") {
          output[`${questionId}.confidence`] =
            answer.answer_confidence.toFixed(4);
        }
        if (answer.prediction_set)
          output[`${questionId}.prediction_set`] =
            answer.prediction_set.join(",");
      }
      if (result.prediction.routing?.model)
        output["model"] = result.prediction.routing.model;

      return { result: needsReview ? "review" : "auto", output };
    },
  };
}
