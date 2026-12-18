/**
 * Minimal local mirror of the `openfox/plugin` contract.
 *
 * Plugins in this workspace declare the contract they consume instead of
 * importing host internals, so a plugin builds without the host installed and
 * cannot depend on a server-only type.
 */

export type LocalizedString = { en: string; fr: string };

export type PluginSettingValue = string | number | boolean;

export interface PluginSettingsOption {
  value: string;
  label: LocalizedString;
  /** Extra explanation shown behind a "i" affordance next to the option. */
  hint?: LocalizedString;
}

export interface PluginSettingsField {
  key: string;
  type:
    | "text"
    | "password"
    | "number"
    | "boolean"
    | "select"
    | "textarea"
    | "path"
    | "button"
    | "status"
    | "list";
  label: LocalizedString;
  description?: LocalizedString;
  default?: PluginSettingValue;
  options?: PluginSettingsOption[];
  required?: boolean;
  secret?: boolean;
  placeholder?: string;
  section?: LocalizedString;
  buttonLabel?: LocalizedString;
  buttonVariant?: "default" | "primary" | "secondary" | "danger" | "ghost";
  rpcMethod?: string;
  browseDirectory?: boolean;
  readOnly?: boolean;
  width?: "full" | "half";
  parentKey?: string;
  /**
   * Where the value lives: `global` (default) or `project`. A `project` field
   * resolves through the current project, so one setting can differ per repo.
   */
  scope?: "global" | "project";
  itemFields?: PluginSettingsField[];
  addLabel?: LocalizedString;
  removeLabel?: LocalizedString;
  minItems?: number;
  maxItems?: number;
}

export interface PluginSettingsSchema {
  fields: PluginSettingsField[];
}

export interface PluginLogger {
  debug(message: string, context?: Record<string, unknown>): void;
  info(message: string, context?: Record<string, unknown>): void;
  warn(message: string, context?: Record<string, unknown>): void;
  error(message: string, context?: Record<string, unknown>): void;
}

export interface PluginContext {
  readonly id: string;
  readonly version: string;
  readonly logger: PluginLogger;
  settings(
    scope?: "global" | "project",
    projectId?: string,
  ): Record<string, PluginSettingValue>;
  notify(request: {
    title: LocalizedString;
    body?: LocalizedString;
    level?: "info" | "success" | "warning" | "error";
  }): void;
  publish(panelId: string | undefined, key: string, value: unknown): void;
}

export interface PluginToolContext {
  sessionId: string;
  workdir: string;
  projectId?: string;
  signal?: AbortSignal;
}

export interface PluginToolResult {
  success: boolean;
  output?: string;
  error?: string;
  metadata?: Record<string, unknown>;
}

export interface PluginTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  /** Runtime gate re-evaluated on every tool listing (hides the tool when false). */
  available?(context?: {
    sessionId?: string;
    projectId?: string;
    workdir?: string;
  }): boolean;
  execute(
    args: Record<string, unknown>,
    context: PluginToolContext,
  ): Promise<PluginToolResult>;
}

export interface PluginWorkflowStepParameter {
  key: string;
  label: LocalizedString;
  type: "text" | "textarea" | "number" | "boolean" | "select";
  description?: LocalizedString;
  default?: string | number | boolean;
  options?: PluginSettingsOption[];
  templateVariables?: string[];
  required?: boolean;
}

export interface PluginWorkflowStepContext {
  workflowId: string;
  stepId: string;
  sessionId: string;
  projectId?: string;
  workdir: string;
  config: Record<string, unknown>;
  variables: Record<string, string>;
  signal?: AbortSignal;
}

export interface PluginWorkflowStepResult {
  result: string;
  output?: Record<string, string>;
}

export interface PluginWorkflowStepType {
  id: string;
  label: LocalizedString;
  description?: LocalizedString;
  icon?: string;
  color?: string;
  /** Result labels the handler can return; the editor offers them as a dropdown. */
  results?: string[];
  parameters: PluginWorkflowStepParameter[];
  execute(
    context: PluginWorkflowStepContext,
  ): Promise<PluginWorkflowStepResult> | PluginWorkflowStepResult;
}

export interface PluginAgentTypeConfigField {
  key: string;
  label: LocalizedString;
  type: "text" | "textarea" | "number" | "boolean" | "select" | "list";
  description?: LocalizedString;
  default?: string | number | boolean;
  options?: PluginSettingsOption[];
  placeholder?: LocalizedString;
  /** Render only for these `select` values of another field. */
  visibleWhen?: { key: string; equals: string[] };
  /** Sub-fields of a `list` field; the value is a JSON array string. */
  itemFields?: PluginAgentTypeConfigField[];
  addLabel?: LocalizedString;
  removeLabel?: LocalizedString;
}

/**
 * An agent type contributed by the plugin. The agent editor lists it next to
 * the built-in Agent / Sub-agent types; selecting it restricts the model picker
 * to `models` from `providerId`, renders `configFields`, and (with
 * `hidesChatOptions`) hides the chat-only fields.
 */
export interface PluginAgentType {
  id: string;
  label: LocalizedString;
  description?: LocalizedString;
  icon?: string;
  color?: string;
  providerId: string;
  models?: string[];
  configFields?: PluginAgentTypeConfigField[];
  hidesChatOptions?: boolean;
}

export type DeclarativeNode =
  | { type: "text"; text: LocalizedString; muted?: boolean }
  | { type: "keyValue"; items: { key: LocalizedString; value: string }[] }
  | {
      type: "badge";
      label: LocalizedString;
      tone?: "neutral" | "info" | "success" | "warning" | "danger";
    }
  | { type: "divider" }
  | {
      type: "callout";
      tone?: "neutral" | "info" | "success" | "warning" | "danger";
      title?: LocalizedString;
      text: LocalizedString;
    }
  | {
      type: "button";
      label: LocalizedString;
      variant?:
        | "default"
        | "primary"
        | "danger"
        | "success"
        | "ghost"
        | "pill"
        | "link";
      onActivate?: PluginActivation;
    }
  | {
      type: "stack";
      direction?: "row" | "column";
      gap?: "none" | "xs" | "sm" | "md" | "lg";
      align?: "start" | "center" | "end" | "stretch";
      children: DeclarativeNode[];
    }
  | {
      type: "card";
      title?: LocalizedString;
      subtitle?: LocalizedString;
      children: DeclarativeNode[];
    }
  | {
      type: "input";
      id: string;
      label?: LocalizedString;
      placeholder?: LocalizedString;
      defaultValue?: string;
      inputType?: "text" | "textarea";
      rows?: number;
      onChange?: PluginActivation;
    }
  | { type: "table"; columns: LocalizedString[]; rows: string[][] };

export type PluginActivation =
  | { kind: "rpc"; method: string; params?: Record<string, unknown> }
  | { kind: "openPanel"; panelId: string }
  | { kind: "closePanel" }
  | { kind: "openUrl"; url: string }
  | { kind: "openSettings"; tab?: string };

export interface PluginUiAction {
  id: string;
  slot: string;
  label: LocalizedString;
  tooltip?: LocalizedString;
  icon?: string;
  variant?: "default" | "primary" | "danger" | "ghost";
  visibleWhen?: {
    hasSession?: boolean;
    hasProject?: boolean;
    hasMessage?: boolean;
  };
  onActivate: PluginActivation;
}

export interface PluginUiPanel {
  id: string;
  title: LocalizedString;
  size?: "sm" | "md" | "lg" | "xl" | "2xl" | "3xl" | "full";
  kind: "declarative" | "iframe";
  content?: DeclarativeNode[];
  footer?: DeclarativeNode[];
  url?: string;
}

export type PluginRpcHandler = (
  params: Record<string, unknown>,
  context: PluginToolContext,
) => unknown | Promise<unknown>;

export interface ProviderAccessContext {
  accessToken?: string;
  accountId?: string;
  headers?: Record<string, string>;
}

export interface ProviderRequestContext {
  providerId: string;
  credentialRef?: string;
  auth?: ProviderAccessContext;
  model?: string;
  catalogModel?: string;
  requestBody?: Record<string, unknown>;
  /** Config stored on the agent driving the request (its type's configFields). */
  agentConfig?: Record<string, unknown>;
}

export interface LLMMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
}

export interface LLMToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface LLMToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface LLMCompletionRequest {
  messages: LLMMessage[];
  tools?: LLMToolDefinition[];
  temperature?: number;
  maxTokens?: number;
  stream?: boolean;
  signal?: AbortSignal;
}

export interface LLMCompletionResponse {
  id: string;
  content: string;
  toolCalls?: LLMToolCall[];
  finishReason: "stop" | "tool_calls" | "length" | "content_filter";
  usage: {
    inputTokens?: number;
    outputTokens?: number;
    cachedInputTokens?: number;
  };
}

export type LLMStreamEvent =
  | { type: "text_delta"; content: string }
  | { type: "thinking_delta"; content: string }
  | {
      type: "tool_call_delta";
      index: number;
      id?: string;
      name?: string;
      arguments?: string;
    }
  | { type: "done"; response: LLMCompletionResponse }
  | { type: "error"; error: string };

export interface ProviderTransportAdapter {
  readonly id: string;
  listModels(context: ProviderRequestContext): Promise<ModelConfig[]>;
  complete(
    request: LLMCompletionRequest,
    context: ProviderRequestContext,
  ): Promise<LLMCompletionResponse>;
  stream(
    request: LLMCompletionRequest,
    context: ProviderRequestContext,
  ): AsyncIterable<LLMStreamEvent>;
}

export interface ModelConfig {
  id: string;
  name?: string;
  contextWindow: number;
  source: "backend" | "user" | "default";
  selected?: boolean;
}

export interface ProviderPreset {
  id: string;
  name: string;
  description: string;
  documentationUrl?: string;
  requiresAuth: boolean;
  authAdapter?: string;
  transportAdapter?: string;
  defaults: {
    name?: string;
    url: string;
    backend: string;
    models?: ModelConfig[];
  };
  missingPluginMessage?: string;
}

/** One decision the provider can answer, exposed as a model id. */
export interface LayaModelSpec {
  /** Model id shown in the model picker. */
  id: string;
  name: string;
  /** Ordered choice labels, or null for a yes/no (noul) decision. */
  criteria: Record<string, string> | string[] | null;
  instructions: string;
  contextWindow?: number;
  /** True for the model whose question is configured in the settings. */
  configurable?: boolean;
}

export interface PluginRegistry {
  readonly context: PluginContext;
  registerTool(tool: PluginTool): void;
  registerPreset(preset: ProviderPreset): void;
  registerTransport(adapter: ProviderTransportAdapter): void;
  registerSettings(schema: PluginSettingsSchema): void;
  registerUiAction(action: PluginUiAction): void;
  registerUiPanel(panel: PluginUiPanel): void;
  registerRpc(method: string, handler: PluginRpcHandler): void;
  registerWorkflowStepType(stepType: PluginWorkflowStepType): void;
  registerAgentType(agentType: PluginAgentType): void;
  registerHook(
    event: string,
    handler: (payload: unknown) => void | Promise<void>,
  ): void;
  registerCommand(command: {
    id: string;
    name: string;
    prompt: string;
    agentMode?: string;
  }): void;
}

export interface PluginDefinition {
  register(registry: PluginRegistry): void | Promise<void>;
  deactivate?(): void | Promise<void>;
}

// ---------------------------------------------------------------------------
// Provider contract (mirrors `openfox/provider`)
// ---------------------------------------------------------------------------

export interface ProviderAuthAdapter {
  readonly id: string;
}

export interface ProviderPluginRuntime {
  mode: "production" | "development";
  configDirectory: string;
}

export interface ProviderPluginRegistry {
  readonly runtime: ProviderPluginRuntime;
  registerAuth(adapter: ProviderAuthAdapter): void;
  registerTransport(adapter: ProviderTransportAdapter): void;
  registerPreset(preset: ProviderPreset): void;
}
