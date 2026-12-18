import { describe, expect, it } from "vitest";
import {
  SETTINGS_KEYS,
  resolveProjectSetting,
  resolveSettings,
} from "./settings.js";

describe("resolveProjectSetting", () => {
  const read =
    (global: Record<string, unknown>, project: Record<string, unknown>) =>
    (
      scope: "global" | "project",
      _projectId?: string,
    ): Record<string, unknown> =>
      scope === "project" ? project : global;

  it("returns the global value when no project is given", () => {
    const merged = resolveProjectSetting(
      read({ allowAgentUse: true }, { allowAgentUse: false }),
      ["allowAgentUse"],
    );
    expect(merged["allowAgentUse"]).toBe(true);
  });

  it("lets a project value win over the global one", () => {
    const merged = resolveProjectSetting(
      read({ allowAgentUse: true }, { allowAgentUse: false }),
      ["allowAgentUse"],
      "p1",
    );
    expect(merged["allowAgentUse"]).toBe(false);
  });

  it("falls back to global when the project stores nothing", () => {
    const merged = resolveProjectSetting(
      read({ allowAgentUse: false }, {}),
      ["allowAgentUse"],
      "p1",
    );
    expect(merged["allowAgentUse"]).toBe(false);
  });

  it("only overrides the keys it is asked about", () => {
    const merged = resolveProjectSetting(
      read({ allowAgentUse: true, timeoutMs: 1000 }, { timeoutMs: 5 }),
      ["allowAgentUse"],
      "p1",
    );
    expect(merged["allowAgentUse"]).toBe(true);
    expect(merged["timeoutMs"]).toBe(1000);
  });
});

describe("resolveSettings", () => {
  it("defaults to allowing AI use and no external server", () => {
    const settings = resolveSettings({});
    expect(settings.allowAgentUse).toBe(true);
    expect(settings.autoStart).toBe(true);
    expect(settings.autoInstall).toBe(false);
    expect(settings.externalBaseUrl).toBeUndefined();
    expect(settings.timeoutMs).toBe(180_000);
  });

  it("reads the AI-use gate", () => {
    expect(
      resolveSettings({ [SETTINGS_KEYS.ALLOW_AGENT_USE]: false }).allowAgentUse,
    ).toBe(false);
    expect(
      resolveSettings({ [SETTINGS_KEYS.ALLOW_AGENT_USE]: "false" })
        .allowAgentUse,
    ).toBe(false);
    expect(
      resolveSettings({ [SETTINGS_KEYS.ALLOW_AGENT_USE]: true }).allowAgentUse,
    ).toBe(true);
  });

  it("trims string values and drops empty ones", () => {
    const settings = resolveSettings({
      [SETTINGS_KEYS.EXTERNAL_URL]: "  http://127.0.0.1:8000  ",
      [SETTINGS_KEYS.SERVE_COMMAND]: "   ",
      [SETTINGS_KEYS.API_KEY]: " token ",
    });
    expect(settings.externalBaseUrl).toBe("http://127.0.0.1:8000");
    expect(settings.serveCommand).toBeUndefined();
    expect(settings.apiKey).toBe("token");
  });

  it("parses numeric settings given as strings", () => {
    const settings = resolveSettings({
      [SETTINGS_KEYS.MIN_CONFIDENCE]: "0.75",
      [SETTINGS_KEYS.TIMEOUT_MS]: "60000",
    });
    expect(settings.minConfidence).toBe(0.75);
    expect(settings.timeoutMs).toBe(60_000);
  });

  it("ignores a non-numeric abstention threshold", () => {
    expect(
      resolveSettings({ [SETTINGS_KEYS.MIN_CONFIDENCE]: "abc" }).minConfidence,
    ).toBeUndefined();
  });
});
