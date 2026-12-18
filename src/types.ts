export interface LocalizedString {
  en: string;
  fr: string;
}

export type LayaQuestionType = "choice" | "score" | "noul" | "box";

export interface LayaChoiceQuestion {
  type: "choice";
  instructions: string;
  /** Label -> short description. A plain string array is also accepted. */
  criteria: Record<string, string> | string[];
}

export interface LayaScoreQuestion {
  type: "score";
  instructions: string;
  /** Each level needs a description. */
  criteria: string[];
}

export interface LayaNoulQuestion {
  type: "noul";
  instructions: string;
}

/** Locates a target in an image; takes no criteria. */
export interface LayaBoxQuestion {
  type: "box";
  instructions: string;
}

export type LayaQuestion =
  LayaChoiceQuestion | LayaScoreQuestion | LayaNoulQuestion | LayaBoxQuestion;

export interface LayaBox {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface LayaQuestions {
  [questionId: string]: LayaQuestion;
}

export interface LayaAnswer {
  type?: LayaQuestionType;
  choice?: string;
  score?: number;
  noul?: number;
  box?: LayaBox;
  probabilities?: Record<string, number>;
  confidence?: number;
  answer_confidence?: number;
  prediction_set?: string[];
  abstain?: boolean;
  unbound?: boolean | null;
  route?: "auto" | "review";
  route_reason?: string;
  readout?: string;
}

export interface LayaUsage {
  input_tokens?: number;
  output_tokens?: number;
  state_tokens?: number;
  state_tokens_dropped?: number;
  truncated?: boolean;
  truncated_questions?: string[];
}

export interface LayaRouting {
  model?: string;
  repo?: string | null;
  reason?: string;
  workflow?: string | null;
}

export interface LayaPrediction {
  model?: string;
  answers: Record<string, LayaAnswer>;
  usage?: LayaUsage;
  routing?: LayaRouting;
}

export interface LayaHealth {
  status: string;
  loaded?: string[];
  device?: string;
  device_is_preference?: boolean;
  checkpoint_devices?: Record<string, string>;
  laya_version?: string;
}

export type LayaState =
  string | Record<string, unknown> | Array<unknown> | null;

export interface LayaPredictOptions {
  model?: string;
  task?: string;
  lang?: string;
  maxLen?: number;
  headMaxLen?: number;
  minConfidence?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface LayaServerConfig {
  baseUrl: string;
  apiKey?: string;
  timeoutMs?: number;
}

export interface LayaSidecarStatus {
  state: "stopped" | "starting" | "running" | "error";
  pid?: number;
  port?: number;
  baseUrl?: string;
  error?: string;
  managed: boolean;
}

export interface LayaSidecarOptions {
  /** Directory holding the managed venv and resolved config. */
  dataDir: string;
  /** Python executable used to build the venv (`python3` by default). */
  pythonPath?: string;
  /** `laya-serve` executable already on PATH; wins over provisioning. */
  serveCommand?: string;
  /** External server URL. When set, the plugin never spawns a process. */
  externalBaseUrl?: string;
  apiKey?: string;
  device?: string;
  defaultModel?: string;
  models?: string[];
  preload?: boolean;
  log?: (
    level: "debug" | "info" | "warn" | "error",
    message: string,
    context?: Record<string, unknown>,
  ) => void;
}
