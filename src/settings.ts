import type { PluginSettingsSchema } from "./openfox.js";
import {
  DEFAULT_SYSTEM_ONE,
  parseCriteria,
  systemOneQuestionType,
  type SystemOneConfig,
} from "./models.js";

export const SETTINGS_KEYS = {
  ALLOW_AGENT_USE: "allowAgentUse",
  AUTO_START: "autoStart",
  AUTO_INSTALL: "autoInstall",
  EXTERNAL_URL: "externalBaseUrl",
  SERVE_COMMAND: "serveCommand",
  PYTHON_PATH: "pythonPath",
  API_KEY: "apiKey",
  DEVICE: "device",
  DEFAULT_MODEL: "defaultModel",
  PRELOAD: "preload",
  MIN_CONFIDENCE: "minConfidence",
  TIMEOUT_MS: "timeoutMs",
  SYSTEM_ONE_TYPE: "systemOneType",
  SYSTEM_ONE_INSTRUCTIONS: "systemOneInstructions",
  SYSTEM_ONE_CRITERIA: "systemOneCriteria",
} as const;

export const SETTINGS: PluginSettingsSchema = {
  fields: [
    {
      section: { en: "Chat integration", fr: "Intégration au chat" },
      key: SETTINGS_KEYS.ALLOW_AGENT_USE,
      type: "boolean",
      scope: "project",
      label: {
        en: "Let the AI call Laya",
        fr: "Autoriser l'IA à utiliser Laya",
      },
      description: {
        en: "Expose the laya_decide tool to the agent. When off, Laya stays available to workflow steps and manual actions, but the model never sees the tool.",
        fr: "Expose l'outil laya_decide à l'agent. Désactivé, Laya reste disponible pour les étapes de workflow et les actions manuelles, mais le modèle ne voit jamais l'outil.",
      },
      default: true,
    },
    {
      key: SETTINGS_KEYS.MIN_CONFIDENCE,
      type: "number",
      label: { en: "Abstention threshold", fr: "Seuil d'abstention" },
      description: {
        en: "Optional min_confidence (0 to 1). Answers below it come back marked low confidence. Leave empty to disable.",
        fr: "min_confidence optionnel (0 à 1). Les réponses en dessous reviennent marquées comme peu fiables. Laisser vide pour désactiver.",
      },
      default: "",
    },
    {
      section: { en: "System One model", fr: "Modèle System One" },
      key: SETTINGS_KEYS.SYSTEM_ONE_TYPE,
      type: "select",
      label: { en: "Question type", fr: "Type de question" },
      description: {
        en: "Primitive the System One model asks: Choice picks one option, Score returns an ordinal level, Noul answers yes/no, Box locates a target in an image.",
        fr: "Primitive interrogée par le modèle System One : Choice choisit une option, Score renvoie un niveau ordonné, Noul répond oui/non, Box localise une cible dans une image.",
      },
      options: [
        {
          value: "choice",
          label: {
            en: "Choice — pick an option",
            fr: "Choice — choisir une option",
          },
        },
        {
          value: "score",
          label: {
            en: "Score — score on a rubric",
            fr: "Score — noter selon une grille",
          },
        },
        {
          value: "noul",
          label: { en: "Noul — is this true?", fr: "Noul — est-ce vrai ?" },
        },
        {
          value: "box",
          label: { en: "Box — where is it?", fr: "Box — où est-ce ?" },
        },
      ],
      default: "choice",
    },
    {
      key: SETTINGS_KEYS.SYSTEM_ONE_INSTRUCTIONS,
      type: "text",
      label: { en: "Question", fr: "Question" },
      description: {
        en: "The single well-scoped question the model answers, e.g. “Which team should handle this request?”.",
        fr: "La question ciblée à laquelle le modèle répond, ex. « Quelle équipe doit traiter cette demande ? ».",
      },
      default: "Which option applies to this state?",
    },
    {
      key: SETTINGS_KEYS.SYSTEM_ONE_CRITERIA,
      type: "textarea",
      label: { en: "Criteria", fr: "Critères" },
      description: {
        en: "Choice: one option per line as label=description. Score: one level per line, easiest first. Noul and Box take no criteria.",
        fr: "Choice : une option par ligne au format libellé=description. Score : un niveau par ligne, du plus faible au plus fort. Noul et Box n’utilisent pas de critères.",
      },
      default: "",
    },
    {
      section: { en: "Runtime", fr: "Exécution" },
      key: SETTINGS_KEYS.EXTERNAL_URL,
      type: "text",
      label: { en: "External laya-serve URL", fr: "URL laya-serve externe" },
      description: {
        en: "Point Laya at an already-running laya-serve (e.g. http://127.0.0.1:8000). When set, the plugin never spawns a process.",
        fr: "Pointer Laya vers un laya-serve déjà démarré (ex. http://127.0.0.1:8000). Si renseigné, le plugin ne lance aucun processus.",
      },
      default: "",
    },
    {
      key: SETTINGS_KEYS.SERVE_COMMAND,
      type: "text",
      label: { en: "laya-serve command", fr: "Commande laya-serve" },
      description: {
        en: "Path to an existing laya-serve executable. Skips venv provisioning.",
        fr: "Chemin vers un exécutable laya-serve existant. Évite le provisioning du venv.",
      },
      default: "",
    },
    {
      key: SETTINGS_KEYS.PYTHON_PATH,
      type: "path",
      label: { en: "Python executable", fr: "Exécutable Python" },
      description: {
        en: "Python 3.10+ used to create the plugin venv. Defaults to python3 on PATH.",
        fr: "Python 3.10+ utilisé pour créer le venv du plugin. Par défaut python3 du PATH.",
      },
      default: "",
      browseDirectory: true,
    },
    {
      key: SETTINGS_KEYS.AUTO_START,
      type: "boolean",
      label: {
        en: "Start Laya with OpenFox",
        fr: "Démarrer Laya avec OpenFox",
      },
      description: {
        en: "Start laya-serve in the background when OpenFox launches (only once it is installed).",
        fr: "Démarrer laya-serve en arrière-plan au lancement d’OpenFox (une fois installé).",
      },
      default: true,
    },
    {
      key: SETTINGS_KEYS.AUTO_INSTALL,
      type: "boolean",
      label: {
        en: "Provision automatically",
        fr: "Provisionner automatiquement",
      },
      description: {
        en: "Allow the plugin to run pip install laya[serve] on first use. Downloads PyTorch and the checkpoints (several GB).",
        fr: "Autoriser le plugin à lancer pip install laya[serve] au premier usage. Télécharge PyTorch et les checkpoints (plusieurs Go).",
      },
      default: false,
    },
    {
      key: SETTINGS_KEYS.API_KEY,
      type: "password",
      label: { en: "layA-serve API key", fr: "Clé API laya-serve" },
      description: {
        en: "Bearer token required by laya-serve when LAYA_API_KEY is set on the server.",
        fr: "Jeton Bearer requis par laya-serve quand LAYA_API_KEY est défini côté serveur.",
      },
      default: "",
      secret: true,
    },
    {
      key: SETTINGS_KEYS.DEVICE,
      type: "select",
      label: { en: "Device", fr: "Périphérique" },
      description: {
        en: "Device laya-serve computes on. Auto lets Laya pick CUDA, then MPS, then CPU.",
        fr: "Périphérique de calcul de laya-serve. Auto laisse Laya choisir CUDA, puis MPS, puis CPU.",
      },
      options: [
        { value: "", label: { en: "Auto", fr: "Auto" } },
        { value: "cpu", label: { en: "CPU", fr: "CPU" } },
        { value: "cuda", label: { en: "CUDA", fr: "CUDA" } },
        {
          value: "mps",
          label: { en: "MPS (Apple GPU)", fr: "MPS (GPU Apple)" },
        },
      ],
      default: "",
    },
    {
      key: SETTINGS_KEYS.DEFAULT_MODEL,
      type: "select",
      label: { en: "Default checkpoint", fr: "Checkpoint par défaut" },
      description: {
        en: "Checkpoint a state with no language evidence falls back to.",
        fr: "Checkpoint utilisé quand l'état n'apporte aucune indication de langue.",
      },
      options: [
        { value: "", label: { en: "Server default", fr: "Défaut serveur" } },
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
      default: "",
    },
    {
      key: SETTINGS_KEYS.PRELOAD,
      type: "boolean",
      label: { en: "Preload checkpoints", fr: "Précharger les checkpoints" },
      description: {
        en: "Build every checkpoint at startup instead of on the first request.",
        fr: "Construire tous les checkpoints au démarrage plutôt qu’à la première requête.",
      },
      default: false,
    },
    {
      key: SETTINGS_KEYS.TIMEOUT_MS,
      type: "number",
      label: { en: "Request timeout (ms)", fr: "Délai de requête (ms)" },
      description: {
        en: "Client-side timeout for a prediction. A cold checkpoint load can take minutes.",
        fr: "Délai côté client pour une prédiction. Un chargement de checkpoint à froid peut prendre des minutes.",
      },
      default: 180000,
    },
    {
      section: { en: "Maintenance", fr: "Maintenance" },
      key: "installLaya",
      type: "button",
      rpcMethod: "install",
      label: {
        en: "Install / repair Laya runtime",
        fr: "Installer / réparer le runtime Laya",
      },
      buttonLabel: { en: "Install Laya", fr: "Installer Laya" },
      buttonVariant: "primary",
      description: {
        en: "Creates the plugin venv and installs laya[serve]. First run downloads several GB.",
        fr: "Crée le venv du plugin et installe laya[serve]. Le premier lancement télécharge plusieurs Go.",
      },
    },
    {
      key: "restartLaya",
      type: "button",
      rpcMethod: "restart",
      label: { en: "Restart laya-serve", fr: "Redémarrer laya-serve" },
      buttonLabel: { en: "Restart", fr: "Redémarrer" },
      description: {
        en: "Stop and start the managed laya-serve process.",
        fr: "Arrêter puis démarrer le processus laya-serve géré.",
      },
    },
  ],
};

type Settings = Record<string, unknown>;

function readString(settings: Settings, key: string): string | undefined {
  const value = settings[key];
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function readBoolean(
  settings: Settings,
  key: string,
  fallback: boolean,
): boolean {
  const value = settings[key];
  if (typeof value === "boolean") return value;
  if (value === "true") return true;
  if (value === "false") return false;
  return fallback;
}

function readSystemOneType(
  settings: Settings,
): SystemOneConfig["questionType"] {
  const value = readString(settings, SETTINGS_KEYS.SYSTEM_ONE_TYPE);
  return systemOneQuestionType(value);
}

function readSystemOneCriteria(
  settings: Settings,
  questionType: SystemOneConfig["questionType"],
): SystemOneConfig["criteria"] {
  const parsed = parseCriteria(
    questionType,
    settings[SETTINGS_KEYS.SYSTEM_ONE_CRITERIA],
  );
  const empty = Array.isArray(parsed)
    ? parsed.length === 0
    : Object.keys(parsed).length === 0;
  if (empty) {
    return questionType === DEFAULT_SYSTEM_ONE.questionType
      ? DEFAULT_SYSTEM_ONE.criteria
      : parsed;
  }
  return parsed;
}

function readNumber(settings: Settings, key: string): number | undefined {
  const value = settings[key];
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

export interface ResolvedSettings {
  allowAgentUse: boolean;
  autoStart: boolean;
  autoInstall: boolean;
  externalBaseUrl?: string;
  serveCommand?: string;
  pythonPath?: string;
  apiKey?: string;
  device?: string;
  defaultModel?: string;
  preload: boolean;
  minConfidence?: number;
  timeoutMs: number;
  systemOneType: SystemOneConfig["questionType"];
  systemOneInstructions: string;
  systemOneCriteria: SystemOneConfig["criteria"];
}

/**
 * Settings that may differ per project. `allowAgentUse` is a `scope: 'project'`
 * field, so it is resolved with the project id and falls back to the global
 * value when the project has none stored.
 */
export function resolveProjectSetting(
  read: (
    scope: "global" | "project",
    projectId?: string,
  ) => Record<string, unknown>,
  keys: string[],
  projectId?: string,
): Record<string, unknown> {
  const global = read("global");
  if (!projectId) return global;
  const project = read("project", projectId);
  const merged: Record<string, unknown> = { ...global };
  for (const key of keys) {
    if (project[key] !== undefined) merged[key] = project[key];
  }
  return merged;
}

export function resolveSettings(settings: Settings): ResolvedSettings {
  const external = readString(settings, SETTINGS_KEYS.EXTERNAL_URL);
  const serveCommand = readString(settings, SETTINGS_KEYS.SERVE_COMMAND);
  const pythonPath = readString(settings, SETTINGS_KEYS.PYTHON_PATH);
  const apiKey = readString(settings, SETTINGS_KEYS.API_KEY);
  const device = readString(settings, SETTINGS_KEYS.DEVICE);
  const defaultModel = readString(settings, SETTINGS_KEYS.DEFAULT_MODEL);
  const minConfidence = readNumber(settings, SETTINGS_KEYS.MIN_CONFIDENCE);
  const timeoutMs = readNumber(settings, SETTINGS_KEYS.TIMEOUT_MS) ?? 180_000;
  const systemOneType = readSystemOneType(settings);
  const systemOneInstructions =
    readString(settings, SETTINGS_KEYS.SYSTEM_ONE_INSTRUCTIONS) ??
    DEFAULT_SYSTEM_ONE.instructions;
  const systemOneCriteria = readSystemOneCriteria(settings, systemOneType);
  return {
    allowAgentUse: readBoolean(settings, SETTINGS_KEYS.ALLOW_AGENT_USE, true),
    autoStart: readBoolean(settings, SETTINGS_KEYS.AUTO_START, true),
    autoInstall: readBoolean(settings, SETTINGS_KEYS.AUTO_INSTALL, false),
    ...(external ? { externalBaseUrl: external } : {}),
    ...(serveCommand ? { serveCommand } : {}),
    ...(pythonPath ? { pythonPath } : {}),
    ...(apiKey ? { apiKey } : {}),
    ...(device ? { device } : {}),
    ...(defaultModel ? { defaultModel } : {}),
    preload: readBoolean(settings, SETTINGS_KEYS.PRELOAD, false),
    ...(minConfidence !== undefined ? { minConfidence } : {}),
    timeoutMs,
    systemOneType,
    systemOneInstructions,
    systemOneCriteria,
  };
}
