import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  register,
  resolveDataDir,
  LAYA_TOOL_NAME,
  LAYA_STEP_TYPE_ID,
} from "./index.js";
import type { PluginRegistry } from "./openfox.js";

interface Registered {
  tools: string[];
  stepTypes: string[];
  agentTypes: string[];
  rpcs: string[];
  uiActions: string[];
  panels: string[];
  commands: string[];
  presets: string[];
  transports: string[];
  settings?: unknown;
}

function fakeRegistry(settings: Record<string, unknown> = {}): {
  registry: PluginRegistry;
  registered: Registered;
} {
  const registered: Registered = {
    tools: [],
    stepTypes: [],
    agentTypes: [],
    rpcs: [],
    uiActions: [],
    panels: [],
    commands: [],
    presets: [],
    transports: [],
  };
  const registry = {
    context: {
      id: "openfox-laya",
      version: "0.1.0",
      runtime: { mode: "production", configDirectory: "/tmp/openfox-test" },
      logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      settings: () => settings,
      notify: vi.fn(),
      publish: vi.fn(),
    },
    registerTool: (tool: { name: string }) => registered.tools.push(tool.name),
    registerSettings: (schema: unknown) => {
      registered.settings = schema;
    },
    registerUiAction: (action: { id: string }) =>
      registered.uiActions.push(action.id),
    registerUiPanel: (panel: { id: string }) =>
      registered.panels.push(panel.id),
    registerRpc: (method: string) => registered.rpcs.push(method),
    registerWorkflowStepType: (stepType: { id: string }) =>
      registered.stepTypes.push(stepType.id),
    registerAgentType: (agentType: { id: string }) =>
      registered.agentTypes.push(agentType.id),
    registerHook: vi.fn(),
    registerCommand: (command: { id: string }) =>
      registered.commands.push(command.id),
    registerPreset: (preset: { id: string }) =>
      registered.presets.push(preset.id),
    registerTransport: (adapter: { id: string }) =>
      registered.transports.push(adapter.id),
  } as unknown as PluginRegistry;
  return { registry, registered };
}

describe("laya plugin registration", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "laya-index-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("registers the tool, workflow step type, panel, actions and RPCs", () => {
    const { registry, registered } = fakeRegistry({ autoStart: false });
    register(registry);

    expect(registered.tools).toEqual([LAYA_TOOL_NAME]);
    expect(registered.stepTypes).toEqual([LAYA_STEP_TYPE_ID]);
    expect(registered.panels).toContain("laya-status");
    expect(registered.uiActions).toEqual([
      "laya-open-panel",
      "laya-decide-message",
    ]);
    expect(registered.commands).toEqual(["laya"]);
    // Laya appears in the model picker as a provider, with one transport.
    expect(registered.presets).toEqual(["laya"]);
    expect(registered.transports).toEqual(["laya-transport"]);
    expect(registered.rpcs.sort()).toEqual(
      [
        "decide",
        "install",
        "installAgent",
        "presets",
        "restart",
        "setTestDraft",
        "start",
        "status",
        "stop",
      ].sort(),
    );
    expect(registered.settings).toBeTruthy();
  });

  it("derives the data directory from the plugin config directory", () => {
    const { registry } = fakeRegistry();
    expect(resolveDataDir(registry.context)).toBe("/tmp/openfox-test/laya");
  });

  it("does not auto-start when the runtime is absent", async () => {
    const { registry } = fakeRegistry({ autoStart: true });
    register(registry);
    // No venv exists under /tmp/openfox-test, so nothing is spawned and no error surfaces.
    expect(registry.context.logger.error).not.toHaveBeenCalled();
  });

  it("exports a deactivate() hook so the managed sidecar is not orphaned on shutdown", async () => {
    // Regression: the plugin never released its child process, so every
    // OpenFox shutdown left a `laya-serve` behind (16+ observed on one machine).
    const { deactivate } = await import("./index.js");
    expect(typeof deactivate).toBe("function");

    // Calling it with no sidecar created yet must be a no-op, not a throw.
    await expect(Promise.resolve(deactivate())).resolves.toBeUndefined();
  });

  it("returns openPanel from the chat decide action so a panel actually opens", async () => {
    const handlers = new Map<string, (...args: unknown[]) => unknown>();
    const { registry } = fakeRegistry({
      autoStart: false,
      externalBaseUrl: "http://127.0.0.1:9",
    });
    (
      registry as unknown as { registerRpc: (m: string, h: never) => void }
    ).registerRpc = (method: string, handler: never) => {
      handlers.set(method, handler as never);
    };
    register(registry);

    const decide = handlers.get("decide");
    expect(decide).toBeDefined();

    // A decision against an unreachable server still names the panel that must
    // open: the chat action depends on it, not on the RPC succeeding.
    const noState = await (
      decide as unknown as (
        p: Record<string, unknown>,
      ) => Promise<Record<string, unknown>>
    )({});
    expect(noState["openPanel"]).toBe("laya-status");
    expect(Array.isArray(noState["content"])).toBe(true);
  });

  it("drives the panel test zone through the draft", async () => {
    const handlers = new Map<string, (...args: unknown[]) => unknown>();
    const { registry } = fakeRegistry({
      autoStart: false,
      externalBaseUrl: "http://127.0.0.1:9",
    });
    (
      registry as unknown as { registerRpc: (m: string, h: never) => void }
    ).registerRpc = (method: string, handler: never) => {
      handlers.set(method, handler as never);
    };
    register(registry);

    const setTestDraft = handlers.get("setTestDraft") as unknown as (
      p: Record<string, unknown>,
    ) => Promise<Record<string, unknown>>;
    const decide = handlers.get("decide") as unknown as (
      p: Record<string, unknown>,
    ) => Promise<Record<string, unknown>>;

    expect(setTestDraft).toBeDefined();

    // The input node writes its id as `fieldId` and the typed text as `value`.
    await setTestDraft({
      fieldId: "testState",
      value: "We were billed twice for March.",
    });
    await setTestDraft({ fieldId: "testPreset", value: "guard" });

    // The status RPC republishes the panel, which must echo the typed draft back
    // into the form — proof the inputs are wired to something the plugin keeps.
    const status = handlers.get("status") as unknown as (
      p: Record<string, unknown>,
    ) => Promise<{ content?: unknown }>;
    const panel = await status({});
    const flat = JSON.stringify(panel.content);
    expect(flat).toContain("We were billed twice for March.");
    expect(flat).toContain('"testPreset"');
    expect(flat).toContain("guard");

    // Run decision with no parameters reads the same draft, so it no longer
    // short-circuits on the empty-state callout: it goes on to call the server
    // (and fails on the unreachable URL, which is the expected outcome here).
    await expect(decide({})).rejects.toThrow(/Cannot reach laya-serve/);
  });
});
