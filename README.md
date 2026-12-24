# Model Guard for Orca
[简体中文](README.zh-CN.md) · [Dubias fingerprint detector](https://lm.ikale.io/) · [Orca plugin API](https://github.com/stablyai/orca/blob/main/docs/reference/plugin-host-api.md)

An **optional, reference-only model fingerprint checker** for Orca. When a supported local Codex or Claude Code terminal starts, Model Guard offers a Run / Skip choice in the status bar. It never blocks the session and never starts a paid model request without a Run choice.

## Workflow

1. Launch a supported local agent. The bottom status bar shows **Awaiting check** with **Run** and **Skip** controls.
2. Run: three independent number challenges are sent to the chosen CLI in empty temporary directories. The sidebar displays progress (0/3 to 3/3). Skip: no requests.
3. View the advisory light and detailed candidate ranking in the Model Guard sidebar. Use the manual recheck form to select a different model or effort. You can cancel a pending round.
4. History (last 30 results) stays in your plugin storage. No raw challenges, replies, credentials, commands or project contents are saved by Model Guard. Clear history from the sidebar.

| Indicator | Meaning |
|---|---|
| Neutral | Untested or skipped |
| Amber | Awaiting choice or inconclusive/failed check |
| Blue | Checking |
| Green | Strong reference-bank match |
| Red | Strong reference-bank discrepancy, **not a confirmed replacement or downgrade** |

Three complete independent samples are required. The result must have a calibrated closed-set ranking, expected candidate ranked first with probability >0.75 for green (a different top candidate needs ≥0.80 for red), and a lead ≥0.20 over the second candidate, and the expected reference ID must exist in the bank. The SDK's explicit closed-set evidence disclaimer does not preclude a relative-similarity badge; other insufficient-evidence flags still do. These thresholds are conservative product heuristics, not validated error-rate guarantees. The probabilities are **closed-set**: they are not posterior probabilities of the underlying service's actual identity. Reference coverage, reasoning effort, provider, routing, system prompts and collection conditions can change behavior. This is not an intelligence benchmark.

## Install (macOS / Linux desktop, Orca 1.4.320+)

Prerequisites: Node 22+, npm, an installed/authenticated supported CLI, and Orca's plugin system enabled.

```sh
git clone https://github.com/czhmartinez/orca-model-guard.git
cd orca-model-guard
npm run setup
orca plugin install https://github.com/czhmartinez/orca-model-guard.git
```

Review the Orca permission prompt; approve only if you trust the plugin. The setup command installs exact dependencies with the checked-in lockfile, without lifecycle scripts, in `~/.local/share/orca-model-guard` so that Git plugin installs do not need bundled node_modules. It makes no model request. Alternatively run `orca plugin dev load .` from the checkout and review its access. In **Settings → Plugins → Model Guard**, set the expected Codex/Claude model, optional reference-bank ID, effort and CLI executable paths. Use an exact bank ID rather than a provider alias if they differ. If the original launch lacks a readable model flag, Model Guard labels its expectation as configured, not observed. In the sidebar you can enter a one-off model, reference ID and effort without changing the agent.

The Run control makes three actual requests in parallel; their duration, token charges and rate-limit impact depend on the model/account. No automatic retries. Timeout defaults to 100 seconds; it is configurable. No automatic switching of provider or accounts.

## Boundaries and privacy

- The current Orca host exposes `agent.launch.before` for new terminal CLI launches; it does not hook restores or every native Chat launch, nor direct typing or an in-session `/model` command. New observable launches prompt again. For an in-session switch, manually recheck with the new model/effort. The status bar represents the most recent check/pending launch in the focused **workspace**, not proof about a specific currently focused pane.
- Automatic prompts ignore SSH, WSL, remote/unsupported agents and complex shell wrappers. Windows automatic checks are intentionally disabled in v0.1; manual checks are experimental on Windows. A probe uses the local CLI, isolated temporary folders and allowlisted routing variables. A manual probe uses its own configured local context, not the running agent's session. It may not share the exact account/provider/route; no future request is verified.
- The worker never forwards the original command, user prompt, source files, history or tool output. Codex runs read-only, ephemeral, disables hooks/web search/memory/subagents and rejects tool-call output; Claude runs with empty tools and strict MCP configuration, disabled local hooks and no session persistence. Both still run official clients using their normal auth and may have global/managed policies or client telemetry outside this plugin's control. Review your CLI config before running.
- Scoring uses a local fixed bank and SDK only, no Dubias web gateway or model credential relay. Standard clients contact their configured model provider for synthetic challenges only. No provider bypass, model masquerading, account pooling or attempts to avoid quotas.
- Orca requires a **trusted-worker** because it must launch local processes. As with any trusted-worker, installation grants user-level access; this source uses only the declared storage/settings/workspace host capabilities and local process launch. No terminal-write, agent-launch, secret-store or workspace-write capabilities.

## Development

```sh
npm test
npm run setup
GUARD_TEST_RUNTIME=1 npm test
orca plugin validate .
orca plugin check .
```

Tests use mocked model processes and actual local bank loading; no paid calls. The license for Model Guard's original code is MIT. The local fingerprint algorithms and reference data are provided by [Dubias](https://github.com/Ikaleio/dubias) under its own terms and installation uses pinned npm packages; no bank is vendored into this repository. Orca is a separate project; this plugin is not affiliated with Orca, Dubias, OpenAI or Anthropic.

### Model selection and incomplete samples
Manual rechecks read the local Orca Codex/Claude Code model catalog and prefill its uniquely advertised default. Select the actual session model and effort, then click Prepare check → Run. A catalog default is only a candidate, not proof of an active native Chat or restored session's model. Unobserved model switches still require manual selection. Missing IDs never create a check history or invoke a model. Incomplete rounds display the valid sample count and sanitized failure categories, never raw responses or credentials.

### Session sampling vs independent diagnostics
Session sampling generates three probes to paste one by one into the exact working chat. Paste back only its numerical replies and explicitly confirm they came from that chat. In manual mode the plugin never reads a transcript or submits a prompt automatically; Copy prompt only writes the synthetic prompt to the local clipboard on click. Raw digits remain transient in the panel and are cleared on completion/cancel; only a ranking summary is saved. The replies in one chat are correlated and outside the independent reference calibration, so this mode shows green only for relative expected-model similarity >75%, otherwise yellow; it is not a calibrated identity judgment. Independent diagnostics use three fresh calls and calibrated closed-set reference ranking, not proof of your working session. The SDK's closed-set disclaimer is separated from unrelated evidence insufficiency; a relative green/red badge is not an identity or quality decision.

### Automatic native-chat sampling
For a local Orca native Chat, open its workspace, choose Session sample → Automatic, refresh the scoped chat list, select an idle chat and verify the expected reference model. Explicitly check the consent box: this will add three synthetic user messages and their replies to that actual conversation. No new inference session or model switch is created.

The worker uses the version-matched local Orca CLI `agent send`, `agent wait`, and `agent read --limit 2`. It checks the exact target ID/host/worktree, idle state, independent successful turn receipt, context epoch, identical user prompt, and one complete numeric assistant reply. It stops without retries on queued/shared/busy/changed/ambiguous/invalid replies. Stopping cannot retract submitted messages. While sampling, avoid other input or model switches. The scoped CLI list may return short previews; these are discarded, not stored or shown. Only necessary session labels are shown, and history stores a short anonymous session tag and scores, not reply text. The original chat itself retains the added messages.

Terminal sessions, SSH/WSL and unverified chats use manual sampling. Green still means relative similarity, not identity proof or a future-turn guarantee. Verified locally against Orca 1.4.320 using read-only session discovery/busy gating and CLI parsing; successful three-turn receipt/reply flow and negative cases are mocked; no existing work chat was used for unauthorized test prompts.
