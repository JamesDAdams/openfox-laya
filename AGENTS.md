# AGENTS.md — openfox-laya

Paths relative to `openfox-plugins/openfox-laya/`.

## Purpose

Brings the [Laya](https://github.com/nandhakishorm/laya) decision engine into OpenFox: a tool the
model can call mid-conversation, a workflow step type, a chat action, an installable sub-agent, and a
status panel that owns the `laya-serve` sidecar process.

## Stack

- TypeScript, ESM, tsup, vitest 3.x
- No runtime dependencies (`fetch` + `node:` builtins only)
- peerDep: `openfox >=2.0.140`

## Commands

```bash
npm run build      # tsup → dist/index.js
npm test           # vitest run
npm run typecheck  # tsc --noEmit
```

## Project Map

```
src/
├── index.ts            # Plugin entry (register): wires tool, step type, RPC, UI, auto-start
├── openfox.ts          # Local mirror of the `openfox/plugin` contract (no host import)
├── types.ts            # Laya wire types (questions, answers, prediction, health, sidecar status)
├── client.ts           # LayaClient: /health, /v1/systemone, /v1/systemone/batch, /v1/route
├── sidecar.ts          # LayaSidecar: venv provisioning, spawn, health wait, stop
├── settings.ts         # SETTINGS schema + resolveSettings
├── decision.ts         # Question parsing/validation, presets, summary + chat metadata
├── run.ts              # runDecision(): the shared tool/step/RPC pipeline
├── tool.ts             # laya_decide (with the `available()` AI-use gate)
├── step.ts             # laya_decision workflow step type
├── agent-template.ts   # Laya Decider sub-agent .agent.md
└── panel.ts            # Declarative panel/decision preview trees
```

## Where to Look What

- **Add a setting** → `src/settings.ts` (`SETTINGS` + `resolveSettings`)
- **Add a preset** → `src/decision.ts` (`PRESETS`)
- **Change the agent-facing summary** → `src/decision.ts` (`summarizePrediction`)
- **Change the chat card** → `src/decision.ts` (`buildDecisionMetadata`)
- **Change sidecar lifecycle** → `src/sidecar.ts`
- **Add an RPC** → `src/index.ts` (`rpc` map) — panel inputs drive `setTestDraft` for the test zone

## Conventions

- `apiVersion: 2`, capabilities: `tools`, `workflows`, `workflowSteps`, `settings`, `ui`, `rpc`, `notifications`
- ESM build only via tsup; `openfox` externalized
- The plugin declares the host contract it consumes in `src/openfox.ts` — never import host internals
- Chat-visible results go through `metadata.pluginMetadata` (`{ title, fields, badges }`), which the
  host renders generically; no plugin-specific React code
- The panel owns a **test zone**. Its inputs carry `onChange: setTestDraft` (the renderer sends
  `{ fieldId, value }` on every keystroke), and "Run decision" carries **no params** so the
  `decide` RPC reads the draft. Never pass `params: { state: '{{testState}}' }` — the renderer
  only interpolates `defaultValue`, not activation params, so it would always send an empty state.

## Cross-Project Dependencies

**Consumes**: `openfox` (peerDep, `PluginRegistry`), `laya-serve` (Python sidecar, spawned).

**Host seams this plugin relies on** (generic, in `openfox/`):

- `registry.registerWorkflowStepType` — plugin workflow step types
- `registry.registerTool` with `available()` — runtime tool visibility gate
- `PluginToolResult.metadata` — plugin metadata reaching the chat renderer
- `messageContent` in RPC params — chat actions receive the selected message

**Touchpoints**:

- OpenFox: `src/plugin/index.ts`, `src/server/plugins/{registry,host,workflow-step-types}.ts`,
  `src/server/workflows/{types,executor}.ts`, `web/src/components/{settings/workflows,shared}`
- Laya: HTTP contract `POST /v1/systemone`, `GET /health`

## Known Gotchas

- `dist/index.js` is what OpenFox loads, not `src/`.
- `abstain` and `route` are not the same signal: gate on `route`.
- The first `Install Laya` downloads PyTorch + checkpoints (several GB); `autoStart` must never
  provision, only start an already-installed runtime.
- `allowAgentUse` is a `scope: 'project'` field: `available(context)` receives the session's
  `projectId`, and `settingsFor(projectId)` resolves project over global. `false` must hide the
  tool from the model _and_ refuse direct calls — the gate covers the first, the tool body the second.
- The `decide` RPC must return `openPanel: 'laya-status'`: chat actions have no panel open, so
  without it the result is written to a store nobody renders.
- The sidecar picks a free port per start; `externalBaseUrl` bypasses spawning entirely.

## Do Not Read / Do Not Touch

- `node_modules/`, `dist/`, `.git/`
- The plugin's venv at `{configDir}/laya/venv` (created at runtime, never committed)

## Further Reading

- [README.md](README.md) — user-facing overview, settings table, question schema
- `openfox/docs/PLUGINS.md` — host plugin contract
- `openfox/AGENTS.md` — host repo guide

---

> After any change affecting structure, a command, a convention, an inter-project contract,
> or a primary flow, update this file in the same commit. If any information is inaccurate, fix it.
