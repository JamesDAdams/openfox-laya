import { homedir } from "node:os";
import { join } from "node:path";
import { LayaClient } from "./client.js";
import { PRESET_NAMES, getPreset } from "./decision.js";
import { LAYA_STEP_TYPE_ID, buildLayaStepType } from "./step.js";
import { LAYA_TOOL_NAME, buildLayaTool } from "./tool.js";
import { LAYA_AGENT_ID, installLayaAgent } from "./agent-template.js";
import { LayaSidecar } from "./sidecar.js";
import {
  SETTINGS,
  SETTINGS_KEYS,
  resolveProjectSetting,
  resolveSettings,
  type ResolvedSettings,
} from "./settings.js";
import {
  buildDecisionPreviewContent,
  buildPanelContent,
  type PanelState,
} from "./panel.js";
import { createLayaTransport, LAYA_TRANSPORT_ID } from "./transport.js";
import {
  LAYA_DEFAULT_CONTEXT_WINDOW,
  LAYA_MODELS,
  SYSTEM_ONE_MODEL_ID,
  type SystemOneConfig,
} from "./models.js";
import { parseState, runDecision } from "./run.js";
import type {
  DeclarativeNode,
  PluginContext,
  PluginRegistry,
  PluginRpcHandler,
  PluginToolContext,
} from "./openfox.js";
import type { LayaQuestionType } from "./types.js";

const PANEL_ID = "laya-status";
const SYSTEM_ONE_AGENT_TYPE_ID = "system-one";
const PROVIDER_TOOL_GATE = LAYA_TOOL_NAME;

/** Settings declared with `scope: 'project'` — resolved per project, else global. */
const PROJECT_SCOPED_KEYS = [SETTINGS_KEYS.ALLOW_AGENT_USE];

/** Where the managed venv and its install marker live. */
export function resolveDataDir(context: PluginContext): string {
  const configDir = (
    context as unknown as { runtime?: { configDirectory?: string } }
  ).runtime?.configDirectory;
  if (configDir) return join(configDir, "laya");
  return join(homedir(), ".config", "openfox", "laya");
}

export function createPluginState(): {
  sidecar: LayaSidecar | undefined;
  settings: ResolvedSettings;
  lastSettings: Record<string, unknown>;
} {
  return {
    sidecar: undefined,
    settings: resolveSettings({}),
    lastSettings: {},
  };
}

/**
 * Sidecar owned by the most recent `register()` call, so `deactivate()` (the
 * plugin lifecycle hook the host calls on shutdown/disable) can stop it.
 *
 * Origin of this hook: OpenFox left one `laya-serve` process behind per
 * shutdown because the plugin never released its child process — 16+ orphans
 * were observed on a single machine, the oldest running for 1d10h, each holding
 * CPU/RAM. `LayaSidecar.stop()` SIGTERMs then SIGKILLs the child, so wiring it
 * here is all that is needed.
 */
let activeSidecar: LayaSidecar | undefined;

export function deactivate(): Promise<void> | void {
  const sidecar = activeSidecar;
  activeSidecar = undefined;
  if (!sidecar) return;
  // Never stop an externally-managed server: the plugin did not spawn it.
  if (sidecar.isExternal()) return;
  return sidecar.stop().then(
    () => undefined,
    () => undefined,
  );
}

export function register(registry: PluginRegistry): void {
  const context = registry.context;
  const dataDir = resolveDataDir(context);
  let sidecar: LayaSidecar | undefined;
  let cached: ResolvedSettings = resolveSettings(
    context.settings() as Record<string, unknown>,
  );

  /** Question the configurable `system-one` model asks, from the settings. */
  const systemOneConfig = (): SystemOneConfig => {
    const settings = refreshSettings();
    return {
      questionType: settings.systemOneType,
      instructions: settings.systemOneInstructions,
      criteria: settings.systemOneCriteria,
    };
  };

  /** Settings for a project: project-scoped fields win over the global value. */
  const settingsFor = (projectId?: string): ResolvedSettings => {
    const merged = resolveProjectSetting(
      (scope, id) => context.settings(scope, id) as Record<string, unknown>,
      PROJECT_SCOPED_KEYS,
      projectId,
    );
    return resolveSettings(merged);
  };

  const refreshSettings = (): ResolvedSettings => {
    cached = settingsFor();
    return cached;
  };

  const getSidecar = (): LayaSidecar => {
    const settings = refreshSettings();
    if (sidecar) {
      const currentExternal = sidecar.getBaseUrl();
      if (
        settings.externalBaseUrl === currentExternal ||
        settings.externalBaseUrl === undefined
      ) {
        return sidecar;
      }
    }
    sidecar = new LayaSidecar({
      dataDir,
      ...(settings.pythonPath ? { pythonPath: settings.pythonPath } : {}),
      ...(settings.serveCommand ? { serveCommand: settings.serveCommand } : {}),
      ...(settings.externalBaseUrl
        ? { externalBaseUrl: settings.externalBaseUrl }
        : {}),
      ...(settings.apiKey ? { apiKey: settings.apiKey } : {}),
      ...(settings.device ? { device: settings.device } : {}),
      ...(settings.defaultModel ? { defaultModel: settings.defaultModel } : {}),
      preload: settings.preload,
      log: (level, message, ctx) => context.logger[level](message, ctx),
    });
    activeSidecar = sidecar;
    return sidecar;
  };

  /** Ensure a client, provisioning and starting the server on demand. */
  const getClient = async (): Promise<LayaClient> => {
    const settings = refreshSettings();
    const sc = getSidecar();
    if (settings.externalBaseUrl) {
      return new LayaClient({
        baseUrl: settings.externalBaseUrl,
        ...(settings.apiKey ? { apiKey: settings.apiKey } : {}),
      });
    }
    if (!sc.isProvisioned() && !settings.serveCommand) {
      if (settings.autoInstall) {
        context.logger.info("Provisioning the Laya runtime on first use");
        await sc.install();
      } else {
        throw new Error(
          'Laya is not installed. Open the Laya plugin panel and click "Install Laya", or enable automatic provisioning in the plugin settings.',
        );
      }
    }
    const status = await sc.ensureRunning();
    if (status.state !== "running" || !status.baseUrl) {
      throw new Error(status.error ?? "laya-serve failed to start");
    }
    return new LayaClient({
      baseUrl: status.baseUrl,
      ...(settings.apiKey ? { apiKey: settings.apiKey } : {}),
    });
  };

  // -------------------------------------------------------------------------
  // Settings
  // -------------------------------------------------------------------------
  registry.registerSettings(SETTINGS);

  // -------------------------------------------------------------------------
  // Provider — each Laya decision is a pickable model (`laya/<id>`)
  // -------------------------------------------------------------------------
  registry.registerTransport(
    createLayaTransport({
      getClient,
      minConfidence: () => refreshSettings().minConfidence,
      timeoutMs: () => refreshSettings().timeoutMs,
      systemOne: () => systemOneConfig(),
    }),
  );
  registry.registerPreset({
    id: "laya",
    name: "Laya",
    description:
      "Typed, calibrated decisions instead of generated text. Pick a Laya decision as the model and the conversation is classified by the local engine.",
    documentationUrl: "https://github.com/nandhakishorm/laya",
    requiresAuth: false,
    transportAdapter: LAYA_TRANSPORT_ID,
    defaults: {
      name: "Laya",
      url: "http://127.0.0.1:0",
      backend: "laya",
      models: LAYA_MODELS.map((model) => ({
        id: model.id,
        name: model.name,
        contextWindow: model.contextWindow ?? LAYA_DEFAULT_CONTEXT_WINDOW,
        source: "backend" as const,
        selected: model.id === LAYA_MODELS[0]!.id,
      })),
    },
  });

  // -------------------------------------------------------------------------
  // Tool — hidden from the model when the user disables AI use
  // -------------------------------------------------------------------------
  registry.registerTool(
    buildLayaTool({
      getClient,
      isAllowed: (availability) =>
        settingsFor(availability?.projectId).allowAgentUse,
      minConfidence: () => refreshSettings().minConfidence,
      timeoutMs: () => refreshSettings().timeoutMs,
    }),
  );

  // -------------------------------------------------------------------------
  // Agent type — a "System One" agent answers typed questions, not chat
  // -------------------------------------------------------------------------
  registry.registerAgentType({
    id: SYSTEM_ONE_AGENT_TYPE_ID,
    label: { en: "System One", fr: "System One" },
    description: {
      en: "Agent backed by the Laya System One model: it answers one typed question (choice, score, yes/no or box) instead of generating prose.",
      fr: "Agent propulsé par le modèle System One de Laya : il répond à une question typée (choix, score, oui/non ou box) au lieu de générer du texte.",
    },
    icon: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 18c2.5 0 3.5-8 6-8s2.5 5 4.5 5S16 6 18.5 6 21 12 21 12"/></svg>',
    color: "#6366f1",
    // The provider instance id is generated per install, so the type pins the
    // model instead: only System One is selectable for this agent type.
    providerId: "*",
    models: [SYSTEM_ONE_MODEL_ID],
    // A System One agent has no chat surface: no tools, no MCP, no prompt.
    hidesChatOptions: true,
    configFields: [
      {
        key: "questionType",
        label: { en: "Question type", fr: "Type de question" },
        type: "select",
        description: {
          en: "The TypeSafe primitive this agent asks.",
          fr: "La primitive TypeSafe que cet agent interroge.",
        },
        options: [
          {
            value: "choice",
            label: {
              en: "Choice — pick an option",
              fr: "Choice — choisir une option",
            },
            hint: {
              en: [
                "CHOICE — pick one option from a fixed list.",
                "",
                "Question",
                "  Which team should handle this request?",
                "",
                "Criteria",
                "  billing=invoices, payments, refunds",
                "  technical=bugs, outages, system errors",
                "  sales=pricing, contracts, plan changes",
                "",
                "State",
                "  My running shoes arrived in the wrong size. Can I swap",
                "  them for a size 10?",
                "",
                "Answer",
                "  choice=billing   confidence=0.78",
                "  probabilities: billing 78%, sales 14%, technical 8%",
                "",
                "Use it when the answer is one of a known set of labels.",
              ].join("\n"),
              fr: [
                "CHOICE — choisir une option dans une liste fixe.",
                "",
                "Question",
                "  Quelle équipe doit traiter cette demande ?",
                "",
                "Critères",
                "  facturation=factures, paiements, remboursements",
                "  technique=bugs, pannes, erreurs système",
                "  ventes=tarifs, contrats, changement d'offre",
                "",
                "État",
                "  Mes chaussures sont arrivées à la mauvaise taille.",
                "  Puis-je les échanger contre du 44 ?",
                "",
                "Réponse",
                "  choice=facturation   confiance=0.78",
                "  probabilités : facturation 78 %, ventes 14 %, technique 8 %",
                "",
                "À utiliser quand la réponse est l'une d'étiquettes connues.",
              ].join("\n"),
            },
          },
          {
            value: "score",
            label: {
              en: "Score — score on a rubric",
              fr: "Score — noter selon une grille",
            },
            hint: {
              en: [
                "SCORE — return an ordinal level on a rubric.",
                "",
                "Question",
                "  How urgent is this request?",
                "",
                "Criteria (ordered, weakest first)",
                "  1. no time pressure",
                "  2. soon",
                "  3. blocking issue or deadline",
                "",
                "State",
                "  The checkout page is down, we launch in one hour.",
                "",
                "Answer",
                "  score=2 (blocking issue or deadline)   confidence=0.91",
                "",
                "Use it when the answer is a position on an ordered scale.",
              ].join("\n"),
              fr: [
                "SCORE — renvoyer un niveau ordonné sur une grille.",
                "",
                "Question",
                "  Quelle est l'urgence de cette demande ?",
                "",
                "Critères (ordonnés, du plus faible au plus fort)",
                "  1. aucune pression de temps",
                "  2. bientôt",
                "  3. blocage ou échéance",
                "",
                "État",
                "  La page de paiement est en panne, on lance dans une heure.",
                "",
                "Réponse",
                "  score=2 (blocage ou échéance)   confiance=0.91",
                "",
                "À utiliser quand la réponse est une position sur une échelle.",
              ].join("\n"),
            },
          },
          {
            value: "noul",
            label: { en: "Noul — is this true?", fr: "Noul — est-ce vrai ?" },
            hint: {
              en: [
                "NOUL — probability that a yes/no statement holds.",
                "",
                "Question",
                "  Does the author threaten to cancel or leave?",
                "",
                "Criteria",
                "  (none — Noul takes no criteria)",
                "",
                "State",
                "  If this is not fixed by Friday I will cancel my",
                "  subscription and move to a competitor.",
                "",
                "Answer",
                "  noul=0.87   -> yes (>= 0.5 means true)",
                "",
                "Use it when the answer is yes/no or a probability of yes.",
              ].join("\n"),
              fr: [
                "NOUL — probabilité qu'un énoncé oui/non soit vrai.",
                "",
                "Question",
                "  L'auteur menace-t-il d'annuler ou de partir ?",
                "",
                "Critères",
                "  (aucun — Noul ne prend pas de critères)",
                "",
                "État",
                "  Si ce n'est pas réglé vendredi, j'annule mon abonnement",
                "  et je passe à un concurrent.",
                "",
                "Réponse",
                "  noul=0.87   -> oui (>= 0.5 signifie vrai)",
                "",
                "À utiliser quand la réponse est oui/non ou une probabilité.",
              ].join("\n"),
            },
          },
          {
            value: "box",
            label: { en: "Box — where is it?", fr: "Box — où est-ce ?" },
            hint: {
              en: [
                "BOX — locate a target in an image (bounding box).",
                "",
                "Question",
                "  the coffee mug in `photo`",
                "",
                "Criteria",
                "  (none — Box takes no criteria)",
                "",
                "State",
                "  an image, sent as an asset",
                "",
                "Answer",
                "  box: top 0.25  bottom 0.82  left 0.44  right 0.84",
                "  confidence=0.92",
                "",
                "Each edge is a fraction of the image width/height,",
                "measured from the top-left corner.",
                "",
                "Use it to find where something is in an image.",
              ].join("\n"),
              fr: [
                "BOX — localiser une cible dans une image (boîte englobante).",
                "",
                "Question",
                "  la tasse de café dans `photo`",
                "",
                "Critères",
                "  (aucun — Box ne prend pas de critères)",
                "",
                "État",
                "  une image, envoyée comme asset",
                "",
                "Réponse",
                "  box : haut 0.25  bas 0.82  gauche 0.44  droite 0.84",
                "  confiance=0.92",
                "",
                "Chaque bord est une fraction de la largeur/hauteur de",
                "l'image, mesurée depuis le coin supérieur gauche.",
                "",
                "À utiliser pour trouver où se trouve un élément.",
              ].join("\n"),
            },
          },
        ],
        default: "choice",
      },
      {
        key: "instructions",
        label: { en: "Question", fr: "Question" },
        type: "text",
        description: {
          en: "One well-scoped question, e.g. “Which team should handle this request?”.",
          fr: "Une question ciblée, ex. « Quelle équipe doit traiter cette demande ? ».",
        },
        placeholder: {
          en: "Which team should handle this?",
          fr: "Quelle équipe doit traiter ceci ?",
        },
        default: "Which option applies to this state?",
      },
      {
        key: "criteriaChoice",
        label: { en: "Criteria", fr: "Critères" },
        type: "list",
        visibleWhen: { key: "questionType", equals: ["choice"] },
        description: {
          en: "One row per option: a label the model can pick, and what that label covers.",
          fr: "Une ligne par option : une étiquette que le modèle peut choisir, et ce qu’elle couvre.",
        },
        addLabel: { en: "Add option", fr: "Ajouter une option" },
        removeLabel: { en: "Remove option", fr: "Supprimer l’option" },
        itemFields: [
          {
            key: "label",
            label: { en: "Label", fr: "Étiquette" },
            type: "text",
            placeholder: { en: "billing", fr: "facturation" },
          },
          {
            key: "description",
            label: { en: "Covers", fr: "Couvre" },
            type: "text",
            placeholder: {
              en: "invoices, payments, refunds",
              fr: "factures, paiements, remboursements",
            },
          },
        ],
      },
      {
        key: "criteriaScore",
        label: { en: "Criteria", fr: "Critères" },
        type: "list",
        visibleWhen: { key: "questionType", equals: ["score"] },
        description: {
          en: "One row per level, ordered weakest to strongest — the row number is the score.",
          fr: "Une ligne par niveau, du plus faible au plus fort — le numéro de ligne est le score.",
        },
        addLabel: { en: "Add level", fr: "Ajouter un niveau" },
        removeLabel: { en: "Remove level", fr: "Supprimer le niveau" },
        itemFields: [
          {
            key: "description",
            label: { en: "Level", fr: "Niveau" },
            type: "text",
            placeholder: {
              en: "no time pressure",
              fr: "aucune pression de temps",
            },
          },
        ],
      },
    ],
  });

  // -------------------------------------------------------------------------
  // Workflow step type
  // -------------------------------------------------------------------------
  registry.registerWorkflowStepType(
    buildLayaStepType({
      getClient,
      minConfidence: () => refreshSettings().minConfidence,
      timeoutMs: () => refreshSettings().timeoutMs,
    }),
  );

  // -------------------------------------------------------------------------
  // Slash command: ask for a decision in the current conversation
  // -------------------------------------------------------------------------
  registry.registerCommand({
    id: "laya",
    name: "Laya",
    prompt: [
      "Use the `laya_decide` tool to make a typed decision over what follows.",
      "",
      "Pick the question set that fits: a `choice` when one label must be picked, a `score` when",
      "the answer is an ordered level, a `noul` when the answer is a yes/no probability. Prefer a",
      "preset (`triage`, `guard`, `moderation`, `router`, `email`) when one already fits.",
      "Then report the decision, its probabilities, and anything marked `abstain` or `route=review`.",
      "",
      "Input:",
    ].join("\n"),
    agentMode: "builder",
  });

  // -------------------------------------------------------------------------
  // RPC + UI
  // -------------------------------------------------------------------------
  // Draft of the panel's test zone. Inputs update it through `setTestDraft`
  // (the renderer sends `fieldId` + `value` on every keystroke), so "Run
  // decision" can read what was typed even though buttons carry no params.
  const testDraft: { state: string; preset: string } = {
    state: "",
    preset: "triage",
  };

  const collectPanelState = async (): Promise<PanelState> => {
    const settings = refreshSettings();
    const sc = getSidecar();
    const probe = await sc.probe();
    const status = sc.getStatus();
    return {
      sidecar: status,
      healthy: probe.running,
      ...(probe.error ? { healthError: probe.error } : {}),
      ...(probe.health?.device ? { device: probe.health.device } : {}),
      ...(probe.health?.loaded ? { loaded: probe.health.loaded } : {}),
      ...(probe.health?.laya_version
        ? { layaVersion: probe.health.laya_version }
        : {}),
      allowAgentUse: settings.allowAgentUse,
      external: sc.isExternal(),
      provisioned: sc.isProvisioned(),
      autoInstall: settings.autoInstall,
      ...(testDraft.state ? { testState: testDraft.state } : {}),
      ...(testDraft.preset ? { testPreset: testDraft.preset } : {}),
    };
  };

  const publishPanel = async (
    extra: DeclarativeNode[] = [],
  ): Promise<DeclarativeNode[]> => {
    const base = buildPanelContent(await collectPanelState());
    const content =
      extra.length > 0
        ? [...base, { type: "divider" as const }, ...extra]
        : base;
    context.publish(PANEL_ID, "content", content);
    return content;
  };

  const rpc: Record<string, PluginRpcHandler> = {
    async status() {
      return { content: await publishPanel() };
    },
    async start() {
      const sc = getSidecar();
      const settings = refreshSettings();
      if (
        !sc.isProvisioned() &&
        !settings.serveCommand &&
        !settings.externalBaseUrl
      ) {
        return {
          content: [
            {
              type: "callout" as const,
              tone: "warning" as const,
              title: { en: "Install Laya first", fr: "Installer Laya d'abord" },
              text: {
                en: 'The runtime is not installed yet. Click "Install Laya" to provision it.',
                fr: "Le runtime n’est pas encore installé. Cliquez sur « Installer Laya » pour le provisionner.",
              },
            },
          ],
        };
      }
      const result = await sc.ensureRunning();
      if (result.state === "error" && result.error) {
        context.notify({
          title: { en: "Laya failed to start", fr: "Laya n’a pas démarré" },
          body: { en: result.error, fr: result.error },
          level: "error",
        });
      }
      return { content: await publishPanel() };
    },
    async stop() {
      await getSidecar().stop();
      return { content: await publishPanel() };
    },
    async install() {
      const sc = getSidecar();
      context.notify({
        title: { en: "Installing Laya", fr: "Installation de Laya" },
        body: {
          en: "Creating the venv and installing laya[serve]. This can take several minutes.",
          fr: "Création du venv et installation de laya[serve]. Cela peut prendre plusieurs minutes.",
        },
        level: "info",
      });
      try {
        await sc.install();
        context.notify({
          title: { en: "Laya installed", fr: "Laya installé" },
          level: "success",
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        context.notify({
          title: {
            en: "Laya install failed",
            fr: "L'installation de Laya a échoué",
          },
          body: { en: message, fr: message },
          level: "error",
        });
        return { content: buildPanelContent(await collectPanelState()) };
      }
      return { content: await publishPanel() };
    },
    async restart() {
      const sc = getSidecar();
      await sc.stop();
      await sc.ensureRunning();
      return { content: await publishPanel() };
    },
    async installAgent(params, rpcContext) {
      const scope = params["scope"] === "project" ? "project" : "global";
      const configDir = resolveDataDir(context).replace(/[/\\]laya$/, "");
      const path = await installLayaAgent(
        scope,
        configDir,
        rpcContext?.workdir,
      );
      context.notify({
        title: {
          en: "Laya sub-agent installed",
          fr: "Sous-agent Laya installé",
        },
        body: { en: path, fr: path },
        level: "success",
      });
      return {
        success: true,
        path,
        agentId: LAYA_AGENT_ID,
        invalidate: ["agents"],
      };
    },
    async setTestDraft(params) {
      // The declarative input/select sends its id as `fieldId` and its new value
      // as `value`, so the panel can drive a real decision from the draft.
      const field = String(params["field"] ?? params["fieldId"] ?? "");
      const value = typeof params["value"] === "string" ? params["value"] : "";
      if (field === "preset") {
        testDraft.preset = value;
      } else {
        testDraft.state = value;
      }
      return { success: true };
    },
    async decide(params) {
      // The panel's test zone passes no explicit state, so fall back to the
      // draft its inputs have been writing to.
      const preset =
        typeof params["preset"] === "string" && params["preset"]
          ? params["preset"]
          : testDraft.preset || undefined;
      const explicitState = params["state"] ?? params["messageContent"];
      const rawState =
        explicitState !== undefined && explicitState !== ""
          ? explicitState
          : testDraft.state || undefined;
      if (rawState !== undefined && typeof rawState === "string")
        testDraft.state = rawState;
      if (preset) testDraft.preset = preset;
      if (rawState === undefined) {
        return {
          openPanel: PANEL_ID,
          content: await publishPanel([
            {
              type: "callout",
              tone: "warning",
              title: {
                en: "Nothing to decide on",
                fr: "Rien sur quoi décider",
              },
              text: {
                en: "Type a text in the test zone above, select a message, then run the decision again.",
                fr: "Saisissez un texte dans la zone de test ci-dessus, sélectionnez un message, puis relancez la décision.",
              },
            },
          ]),
        };
      }
      const state = parseState(rawState);
      const questions = params["questions"];
      const client = await getClient();
      const settings = refreshSettings();
      const result = await runDecision({
        client,
        state,
        ...(preset ? { preset } : {}),
        ...(questions !== undefined ? { questions } : {}),
        ...(!preset && questions === undefined ? { preset: "triage" } : {}),
        ...(settings.minConfidence !== undefined
          ? { minConfidence: settings.minConfidence }
          : {}),
        timeoutMs: settings.timeoutMs,
      });
      const needsReview = Object.values(result.prediction.answers).some(
        (answer) => answer.route === "review" || answer.abstain === true,
      );
      // The chat action has no panel open, so name one: the host opens it and
      // applies `content` in the same round-trip. The panel's own test zone
      // calls this too, and gets the status panel with the result appended.
      const preview = buildDecisionPreviewContent({
        summary: result.summary,
        route: needsReview ? "review" : "auto",
        questions: Object.entries(result.questions).map(([id, question]) => ({
          id,
          type: question.type as LayaQuestionType,
        })),
        ...(result.prediction.routing?.model
          ? { model: result.prediction.routing.model }
          : {}),
      });
      return {
        openPanel: PANEL_ID,
        content: await publishPanel(preview),
        summary: result.summary,
        metadata: result.metadata,
      };
    },
    async presets() {
      return {
        presets: PRESET_NAMES.map((name) => ({
          name,
          questions: Object.keys(getPreset(name) ?? {}),
        })),
      };
    },
  };

  for (const [method, handler] of Object.entries(rpc)) {
    registry.registerRpc(method, handler);
  }

  registry.registerUiPanel({
    id: PANEL_ID,
    title: { en: "Laya decisions", fr: "Décisions Laya" },
    size: "lg",
    kind: "declarative",
    content: buildPanelContent({
      sidecar: { state: "stopped", managed: true },
      healthy: false,
      allowAgentUse: cached.allowAgentUse,
      external: false,
      provisioned: false,
      autoInstall: cached.autoInstall,
    }),
    footer: [
      {
        type: "button",
        label: { en: "Open settings", fr: "Ouvrir les paramètres" },
        variant: "ghost",
        onActivate: { kind: "openSettings" },
      },
    ],
  });

  // Header/session access point to the status panel
  registry.registerUiAction({
    id: "laya-open-panel",
    slot: "header.actions",
    label: { en: "Laya", fr: "Laya" },
    tooltip: {
      en: "Laya decision engine: runtime status and typed decisions",
      fr: "Moteur de décision Laya : état du runtime et décisions typées",
    },
    icon: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 18c2.5 0 3.5-8 6-8s2.5 5 4.5 5S16 6 18.5 6 21 12 21 12"/></svg>',
    onActivate: { kind: "openPanel", panelId: PANEL_ID },
  });

  // Chat action: decide on the selected message
  registry.registerUiAction({
    id: "laya-decide-message",
    slot: "message.actions",
    label: { en: "Decide with Laya", fr: "Décider avec Laya" },
    tooltip: {
      en: "Run a typed Laya decision over this message",
      fr: "Lancer une décision typée Laya sur ce message",
    },
    icon: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 18c2.5 0 3.5-8 6-8s2.5 5 4.5 5S16 6 18.5 6 21 12 21 12"/></svg>',
    visibleWhen: { hasMessage: true },
    onActivate: { kind: "rpc", method: "decide" },
  });

  // Install the sub-agent on load so it is selectable out of the box: the
  // plugin ships one, and requiring a manual click made it invisible.
  const configDir = resolveDataDir(context).replace(/[/\\]laya$/, "");
  void installLayaAgent("global", configDir).catch((error: unknown) => {
    context.logger.warn("Laya sub-agent auto-install failed", {
      error: error instanceof Error ? error.message : String(error),
    });
  });

  // Auto-start once the runtime exists: never provisions from the lifecycle.
  if (cached.autoStart) {
    const sc = getSidecar();
    if (sc.isProvisioned() || cached.serveCommand) {
      void sc.ensureRunning().catch((error: unknown) => {
        context.logger.warn("Laya auto-start failed", {
          error: error instanceof Error ? error.message : String(error),
        });
      });
    }
  }

  context.logger.info("Laya plugin registered", {
    dataDir,
    presets: PRESET_NAMES.length,
    stepType: LAYA_STEP_TYPE_ID,
  });
}

export {
  LAYA_TOOL_NAME,
  LAYA_STEP_TYPE_ID,
  LAYA_AGENT_ID,
  PROVIDER_TOOL_GATE,
  PRESET_NAMES,
};
export type { PluginToolContext };
