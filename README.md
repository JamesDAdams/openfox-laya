# openfox-laya

Laya decision engine for OpenFox. Laya answers **typed decisions** (a `choice` label, an ordinal
`score`, or the probability of a `noul` yes/no) over any text in a single forward pass, with
calibrated probabilities, a conformal prediction set and an honest `abstain`.

Upstream: [nandhakishorm/laya](https://github.com/nandhakishorm/laya).

## What the plugin adds

| Surface                | How it appears                                                                                                                                                                                                     |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Chat tools**         | `laya_decide` — the model can call Laya mid-conversation and render the decision inline. Gated by the _Let the AI call Laya_ setting.                                                                              |
| **Workflow step type** | _Laya decision_ in the workflow editor. Returns `auto` or `review`, so `step_result` transitions can branch on it.                                                                                                 |
| **Chat action**        | _Decide with Laya_ in a message's context menu, using the `triage` preset by default.                                                                                                                              |
| **Sub-agent**          | _Laya Decider_ — a `subagent: true` agent allowed to call only `laya_decide`, installable from the panel.                                                                                                          |
| **Panel**              | Runtime status (process, URL, device, loaded checkpoints), install/start/stop/restart controls, and a **test zone**: type a text, pick a preset, run the decision, and read the answers without leaving the panel. |

## Runtime

Laya is a Python package. The plugin runs it as a managed sidecar:

```
laya-serve  (FastAPI, Jev-compatible HTTP API)
     ▲  POST /v1/systemone  ·  GET /health
     │
openfox-laya plugin  ──HTTP──▶  OpenFox
```

Three modes, checked in order:

1. **External URL** — `externalBaseUrl` is set: the plugin only talks HTTP, never spawns.
2. **Existing binary** — `serveCommand` points at an installed `laya-serve`.
3. **Managed** — `Install Laya` creates a private venv under
   `{configDir}/laya/venv` and runs `pip install laya[serve]`.

The first install downloads PyTorch and the checkpoints (several GB). `autoInstall` lets the
plugin do it on first use instead of waiting for the panel button.

Relevant environment on the spawned process: `LAYA_HOST`, `LAYA_PORT` (a free port),
`LAYA_DEVICE`, `LAYA_DEFAULT_MODEL`, `LAYA_MODELS`, `LAYA_PRELOAD`, `LAYA_API_KEY`.

## Settings

| Key               | Purpose                                                                                                                                             |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `allowAgentUse`   | Expose `laya_decide` to the model. **Project-scoped**: can be off for one repo and on elsewhere. Off ⇒ the tool is hidden and refuses direct calls. |
| `minConfidence`   | Optional `min_confidence` abstention gate (`0`–`1`).                                                                                                |
| `externalBaseUrl` | Use a running `laya-serve`; disables spawning.                                                                                                      |
| `serveCommand`    | Path to an existing `laya-serve`; skips provisioning.                                                                                               |
| `pythonPath`      | Python 3.10+ used to build the venv.                                                                                                                |
| `autoStart`       | Start the managed server with OpenFox (never provisions).                                                                                           |
| `autoInstall`     | Allow `pip install laya[serve]` on first use.                                                                                                       |
| `apiKey`          | Bearer token when the server sets `LAYA_API_KEY`.                                                                                                   |
| `device`          | `auto` / `cpu` / `cuda` / `mps`.                                                                                                                    |
| `defaultModel`    | Fallback checkpoint for states with no language evidence.                                                                                           |
| `preload`         | Build every checkpoint at startup.                                                                                                                  |
| `timeoutMs`       | Client-side prediction timeout.                                                                                                                     |

## Questions

```json
{
  "department": {
    "type": "choice",
    "instructions": "Which department should handle this?",
    "criteria": { "billing": "invoices, refunds", "technical": "bugs, outages" }
  },
  "urgency": {
    "type": "score",
    "instructions": "How urgent is this?",
    "criteria": ["not urgent", "soon", "blocking"]
  },
  "churn_risk": {
    "type": "noul",
    "instructions": "Does the user threaten to cancel?"
  }
}
```

Presets: `triage`, `guard`, `moderation`, `router`, `email`. A `preset` and inline `questions`
can be combined; inline questions win on a key conflict.

## Reading an answer

Gate on `route`, never on a raw confidence number:

- `route: "auto"` — act on it.
- `route: "review"` — Laya abstained, or the conformal set holds several options.
- `abstain` — the engine declines to commit.
- `unbound` — the input looks off-distribution (reported, does not route on its own).

## Commands

```bash
npm install
npm run build      # tsup → dist/index.js
npm test           # vitest
npm run typecheck  # tsc --noEmit
```

## Deploying in OpenFox dev

```bash
npm run build
ln -sfn "$(pwd)" "$HOME/Library/Application Support/openfox-dev/plugins/openfox-laya"
```
