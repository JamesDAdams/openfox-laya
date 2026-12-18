import type { DeclarativeNode } from "./openfox.js";
import type { LayaSidecarStatus } from "./types.js";

export interface PanelState {
  sidecar: LayaSidecarStatus;
  healthy: boolean;
  healthError?: string;
  device?: string;
  loaded?: string[];
  layaVersion?: string;
  allowAgentUse: boolean;
  external: boolean;
  provisioned: boolean;
  autoInstall: boolean;
  /** Value of the test-decision textarea, echoed back so typing survives a refresh. */
  testState?: string;
  testPreset?: string;
}

function statusTone(
  state: LayaSidecarStatus["state"],
): "neutral" | "info" | "success" | "warning" | "danger" {
  if (state === "running") return "success";
  if (state === "starting") return "info";
  if (state === "error") return "danger";
  return "neutral";
}

export function buildPanelContent(state: PanelState): DeclarativeNode[] {
  const url = state.sidecar.baseUrl ?? "—";
  const rows: { key: { en: string; fr: string }; value: string }[] = [
    { key: { en: "Process", fr: "Processus" }, value: state.sidecar.state },
    {
      key: { en: "Mode", fr: "Mode" },
      value: state.external ? "external" : "managed",
    },
    { key: { en: "URL", fr: "URL" }, value: url },
  ];
  if (state.sidecar.pid)
    rows.push({
      key: { en: "PID", fr: "PID" },
      value: String(state.sidecar.pid),
    });
  if (state.device)
    rows.push({
      key: { en: "Device", fr: "Périphérique" },
      value: state.device,
    });
  if (state.layaVersion)
    rows.push({ key: { en: "laya", fr: "laya" }, value: state.layaVersion });
  if (state.loaded) {
    rows.push({
      key: { en: "Checkpoints", fr: "Checkpoints" },
      value:
        state.loaded.length > 0 ? state.loaded.join(", ") : "none loaded yet",
    });
  }
  rows.push({
    key: { en: "AI may call Laya", fr: "L'IA peut appeler Laya" },
    value: state.allowAgentUse ? "yes" : "no",
  });

  const content: DeclarativeNode[] = [
    {
      type: "stack",
      direction: "row",
      gap: "sm",
      align: "center",
      children: [
        {
          type: "badge",
          label: {
            en: `laya-serve: ${state.sidecar.state}`,
            fr: `laya-serve : ${state.sidecar.state}`,
          },
          tone: statusTone(state.sidecar.state),
        },
        {
          type: "badge",
          label: state.healthy
            ? { en: "healthy", fr: "opérationnel" }
            : { en: "not answering", fr: "ne répond pas" },
          tone: state.healthy ? "success" : "warning",
        },
      ],
    },
    { type: "keyValue", items: rows },
  ];

  if (state.sidecar.error || state.healthError) {
    content.push({
      type: "callout",
      tone: "danger",
      title: { en: "Last error", fr: "Dernière erreur" },
      text: {
        en: state.sidecar.error ?? state.healthError ?? "",
        fr: state.sidecar.error ?? state.healthError ?? "",
      },
    });
  }

  if (!state.provisioned && !state.external) {
    content.push({
      type: "callout",
      tone: "info",
      title: {
        en: "Laya is not installed yet",
        fr: "Laya n'est pas encore installé",
      },
      text: {
        en: "The plugin creates a private Python venv and installs laya[serve]. The first install downloads PyTorch and the checkpoints (several GB).",
        fr: "Le plugin crée un venv Python privé et installe laya[serve]. La première installation télécharge PyTorch et les checkpoints (plusieurs Go).",
      },
    });
  }

  content.push({
    type: "stack",
    direction: "row",
    gap: "sm",
    children: [
      ...(state.provisioned || state.external
        ? [
            {
              type: "button" as const,
              label: { en: "Start", fr: "Démarrer" },
              variant: "primary" as const,
              onActivate: { kind: "rpc" as const, method: "start" },
            },
            {
              type: "button" as const,
              label: { en: "Stop", fr: "Arrêter" },
              variant: "danger" as const,
              onActivate: { kind: "rpc" as const, method: "stop" },
            },
          ]
        : [
            {
              type: "button" as const,
              label: { en: "Install Laya", fr: "Installer Laya" },
              variant: "primary" as const,
              onActivate: { kind: "rpc" as const, method: "install" },
            },
          ]),
      {
        type: "button",
        label: { en: "Install sub-agent", fr: "Installer le sous-agent" },
        onActivate: { kind: "rpc", method: "installAgent" },
      },
      {
        type: "button",
        label: { en: "Refresh", fr: "Rafraîchir" },
        onActivate: { kind: "rpc", method: "status" },
      },
    ],
  });

  // Test zone: run a real decision against the running server without leaving
  // the panel. The typed values are kept in a draft (updated through `onChange`
  // → `setTestDraft` RPC, like the multi-repo panel does with its branch draft),
  // so the "Run decision" button can read them and a re-render keeps them.
  content.push({
    type: "card",
    title: { en: "Test a decision", fr: "Tester une décision" },
    children: [
      {
        type: "input",
        id: "testState",
        label: { en: "Text to decide on", fr: "Texte sur lequel décider" },
        inputType: "textarea",
        rows: 4,
        placeholder: {
          en: "We were billed twice for March. Please refund the duplicate today.",
          fr: "Nous avons été facturés deux fois en mars. Merci de rembourser le doublon.",
        },
        ...(state.testState ? { defaultValue: state.testState } : {}),
        onChange: {
          kind: "rpc",
          method: "setTestDraft",
          params: { field: "state" },
        },
      },
      {
        type: "input",
        id: "testPreset",
        label: { en: "Preset", fr: "Preset" },
        inputType: "text",
        ...(state.testPreset ? { defaultValue: state.testPreset } : {}),
        placeholder: { en: "triage", fr: "triage" },
        onChange: {
          kind: "rpc",
          method: "setTestDraft",
          params: { field: "preset" },
        },
      },
      {
        type: "stack",
        direction: "row",
        gap: "sm",
        children: [
          {
            type: "button",
            label: { en: "Run decision", fr: "Lancer la décision" },
            variant: "primary",
            // No params: the handler reads the draft, so it always sees what was typed.
            onActivate: { kind: "rpc", method: "decide" },
          },
          ...["triage", "guard", "moderation", "router", "email"].map(
            (preset) => ({
              type: "button" as const,
              label: { en: preset, fr: preset },
              variant: "ghost" as const,
              onActivate: {
                kind: "rpc" as const,
                method: "decide",
                params: { preset },
              },
            }),
          ),
        ],
      },
    ],
  });

  return content;
}

export interface DecisionPreview {
  summary: string;
  route: "auto" | "review";
  questions: { id: string; type: string }[];
  model?: string;
}

export function buildDecisionPreviewContent(
  preview: DecisionPreview,
): DeclarativeNode[] {
  const nodes: DeclarativeNode[] = [
    {
      type: "stack",
      direction: "row",
      gap: "sm",
      children: [
        {
          type: "badge",
          label: {
            en: `route: ${preview.route}`,
            fr: `route : ${preview.route}`,
          },
          tone: preview.route === "auto" ? "success" : "warning",
        },
        ...(preview.model
          ? [
              {
                type: "badge" as const,
                label: { en: preview.model, fr: preview.model },
                tone: "info" as const,
              },
            ]
          : []),
      ],
    },
    {
      type: "table",
      columns: [
        { en: "Question", fr: "Question" },
        { en: "Type", fr: "Type" },
      ],
      rows: preview.questions.map((q) => [q.id, q.type]),
    },
    {
      type: "card",
      title: { en: "Answers", fr: "Réponses" },
      children: preview.summary
        .split("\n")
        .filter(Boolean)
        .map((line) => ({
          type: "text" as const,
          text: { en: line, fr: line },
        })),
    },
  ];
  return nodes;
}
