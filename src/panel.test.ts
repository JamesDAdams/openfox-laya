import { describe, expect, it } from "vitest";
import {
  buildDecisionPreviewContent,
  buildPanelContent,
  type PanelState,
} from "./panel.js";
import type { DeclarativeNode } from "./openfox.js";

const BASE: PanelState = {
  sidecar: {
    state: "running",
    managed: true,
    baseUrl: "http://127.0.0.1:8000",
    pid: 42,
  },
  healthy: true,
  device: "mps",
  loaded: ["english"],
  layaVersion: "0.6.0",
  allowAgentUse: true,
  external: false,
  provisioned: true,
  autoInstall: false,
};

type AnyNode = DeclarativeNode | { [key: string]: unknown };

function flatten(nodes: DeclarativeNode[]): AnyNode[] {
  const out: AnyNode[] = [];
  for (const node of nodes) {
    out.push(node as AnyNode);
    const children = (node as { children?: DeclarativeNode[] }).children;
    if (Array.isArray(children)) out.push(...flatten(children));
  }
  return out;
}

function collectButtons(
  nodes: DeclarativeNode[],
): { label: string; method?: string; params?: Record<string, unknown> }[] {
  return flatten(nodes)
    .filter((n) => (n as { type?: string }).type === "button")
    .map((n) => {
      const button = n as {
        label?: { en?: string };
        onActivate?: { method?: string; params?: Record<string, unknown> };
      };
      return {
        label: button.label?.en ?? "",
        ...(button.onActivate?.method
          ? { method: button.onActivate.method }
          : {}),
        ...(button.onActivate?.params
          ? { params: button.onActivate.params }
          : {}),
      };
    });
}

describe("buildPanelContent", () => {
  it("shows the runtime status rows", () => {
    const nodes = flatten(buildPanelContent(BASE));
    const keyValue = nodes.find(
      (n) => (n as { type?: string }).type === "keyValue",
    ) as { items: { key: { en: string }; value: string }[] } | undefined;
    expect(keyValue).toBeDefined();
    const values = keyValue!.items.map((i) => i.value);
    expect(values).toContain("http://127.0.0.1:8000");
    expect(values).toContain("mps");
    expect(values).toContain("english");
    expect(values).toContain("0.6.0");
  });

  it("offers install/start/stop lifecycle buttons", () => {
    const methods = collectButtons(buildPanelContent(BASE)).map(
      (b) => b.method,
    );
    expect(methods).toContain("start");
    expect(methods).toContain("stop");
    expect(methods).toContain("installAgent");
  });

  it("offers Install Laya when the runtime is missing", () => {
    const methods = collectButtons(
      buildPanelContent({ ...BASE, provisioned: false }),
    ).map((b) => b.method);
    expect(methods).toContain("install");
    expect(methods).not.toContain("start");
  });

  it("renders a decision test zone with a textarea, a preset field and a run button", () => {
    const nodes = flatten(buildPanelContent(BASE));
    const inputs = nodes.filter(
      (n) => (n as { type?: string }).type === "input",
    ) as {
      id: string;
      inputType?: string;
      defaultValue?: string;
      onChange?: { method?: string };
    }[];
    const textarea = inputs.find((i) => i.inputType === "textarea");
    expect(textarea).toBeDefined();
    expect(textarea!.id).toBe("testState");

    // Each input writes its value into the plugin draft, so the button below can
    // read what was typed (buttons carry no params of their own).
    expect(textarea!.onChange?.method).toBe("setTestDraft");
    expect(inputs.find((i) => i.id === "testPreset")?.onChange?.method).toBe(
      "setTestDraft",
    );

    const runButton = collectButtons(buildPanelContent(BASE)).find(
      (b) => b.label === "Run decision",
    );
    expect(runButton).toBeDefined();
    expect(runButton!.method).toBe("decide");
    // No params: the RPC reads the draft the inputs wrote to.
    expect(runButton!.params).toBeUndefined();
  });

  it("has a preset shortcut button that passes the preset explicitly", () => {
    const guard = collectButtons(buildPanelContent(BASE)).find(
      (b) => b.label === "guard",
    );
    expect(guard).toBeDefined();
    expect(guard!.method).toBe("decide");
    expect(guard!.params).toEqual({ preset: "guard" });
  });

  it("offers a shortcut button per preset", () => {
    const labels = collectButtons(buildPanelContent(BASE)).map((b) => b.label);
    for (const preset of ["triage", "guard", "moderation", "router", "email"]) {
      expect(labels).toContain(preset);
    }
  });

  it("echoes the typed test state and preset back into the form", () => {
    const nodes = flatten(
      buildPanelContent({
        ...BASE,
        testState: "billed twice",
        testPreset: "guard",
      }),
    );
    const inputs = nodes.filter(
      (n) => (n as { type?: string }).type === "input",
    ) as {
      id: string;
      defaultValue?: string;
    }[];
    expect(inputs.find((i) => i.id === "testState")?.defaultValue).toBe(
      "billed twice",
    );
    expect(inputs.find((i) => i.id === "testPreset")?.defaultValue).toBe(
      "guard",
    );

    expect(inputs.find((i) => i.id === "testPreset")?.defaultValue).toBe(
      "guard",
    );

    // The run button stays param-less, so it always reads the live draft.
    const runButton = collectButtons(
      buildPanelContent({
        ...BASE,
        testState: "billed twice",
        testPreset: "guard",
      }),
    ).find((b) => b.label === "Run decision");
    expect(runButton!.method).toBe("decide");
    expect(runButton!.params).toBeUndefined();
  });

  it("surfaces the last error as a danger callout", () => {
    const nodes = flatten(
      buildPanelContent({
        ...BASE,
        healthy: false,
        sidecar: { state: "error", managed: true, error: "boom" },
      }),
    );
    const callout = nodes.find(
      (n) => (n as { type?: string }).type === "callout",
    ) as { tone?: string; text?: { en: string } } | undefined;
    expect(callout?.tone).toBe("danger");
    expect(callout?.text?.en).toBe("boom");
  });
});

describe("buildDecisionPreviewContent", () => {
  it("renders the route badge, the question table and the answers", () => {
    const nodes = buildDecisionPreviewContent({
      summary: "department=billing p=0.910\nmodel=english",
      route: "auto",
      questions: [{ id: "department", type: "choice" }],
      model: "english",
    });
    const table = flatten(nodes).find(
      (n) => (n as { type?: string }).type === "table",
    ) as { rows: string[][] } | undefined;
    expect(table?.rows).toEqual([["department", "choice"]]);
    expect(
      flatten(nodes).some((n) => (n as { type?: string }).type === "card"),
    ).toBe(true);
  });

  it("marks a review route as warning", () => {
    const nodes = buildDecisionPreviewContent({
      summary: "x=1",
      route: "review",
      questions: [],
    });
    const badge = flatten(nodes).find(
      (n) => (n as { type?: string }).type === "badge",
    ) as { tone?: string } | undefined;
    expect(badge?.tone).toBe("warning");
  });
});
