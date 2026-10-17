# Local models: agents that run with no internet (2026-10-16)

Brandon, from a GTC handout photo: *"Plan out how we can integrate NVIDIA AI into the App so it can run without any network connection, and truly local."*

Status: **plan, not started.** Nothing below is built. Three decisions at the bottom need an answer before Phase 1.

---

## The short version

1. **The app is closer than it looks.** The BYOK engine already speaks the OpenAI-compatible wire with a custom `baseUrl`, and its own comments name Ollama and LM Studio as targets. Point it at a local server today and most of the app works.
2. **"NVIDIA AI" in practice means llama.cpp + open models, not an NVIDIA SDK.** NVIDIA's own product (NIM) runs on Windows only through WSL2 and not at all on Mac, so it cannot ship inside a Tauri installer. NVIDIA's actual consumer strategy is to push its RTX speed-ups upstream into llama.cpp and Ollama (CES Jan 2026, IFA Sep 2026) and to release Nemotron open models. So: we ship **llama-server** (MIT) as a sidecar, built with CUDA on Windows/Linux and Metal on Mac, and we offer **Nemotron** and **Qwen** models.
3. **Four things stop it being truly offline today**, listed in Phase 1 and 4. None is large.
4. **The handout in the photo is almost certainly fake.** GTC 2026 was real (San Jose, March 16–19), but there is no record of that handout or of Jensen saying "Why are you still renting intelligence when you can own it?". The model names on it are real (Qwen3.8-27B, Devstral Small 2). **Do not quote it in marketing or the deck.** The "$700 → $10" math also compares three top-tier subscriptions against one local model; a 27B model on a 3090 is good, but it is not Claude or GPT-5.6 on long agentic work.

---

## What breaks offline today (found by reading the code)

| # | Problem | Where | Effect |
|---|---|---|---|
| 1 | Sign-in gate needs a non-empty key and a 200 from `${baseUrl}/v1/models` | `byok.ts` `auth()` ~1500, `App.tsx:205` | Empty key or local server down → a sign-in screen you cannot get past |
| 2 | Default model policy is cloud ids (`claude-sonnet-5` / `gpt-5.6-luna`) | `core/pricing.ts:282` | A new agent asks the local server for a model it doesn't have |
| 3 | A $0 local turn is `unpriced` → "price unknown" | `byok.ts:448`, `RunView.tsx:39`, `Spend.tsx:188` | Every local turn reads as a reporting gap instead of "free" |
| 4 | No sidecar binary, no model download | `tauri.conf.json` has no llama runtime | User has to install Ollama themselves |
| 5 | Weak-model tool calling: args that fail to parse become `{}` silently; calls emitted as text are dropped; `tool_choice:'none'` on wrap-up is rejected by some servers; all ~90 MCP tools are sent every turn; no `max_tokens` | `byok.ts:315`, `:1130`, `:1205`, `wire.ts:116` | Agent "does nothing" or calls tools with empty args |
| 6 | Network-only features with no offline explanation: web_search/fetch, x402/wallet RPCs, npx connectors on first start, voice model + ONNX first download, Gateway extras | `browser/src/web.ts`, `builtin/evm.ts`, `connectors/catalog.ts`, `voice/model.ts` | They fail per call; the turn survives, but the agent and person aren't told why |

What already works offline: no telemetry, no CDN fonts (CSP is `'self'` + 127.0.0.1), updater errors count as "no update", Gateway side calls only run with a Lobstack key, browser uses the system Edge/Chrome.

---

## Architecture

```
Tauri shell ──spawns──▶ daemon (node) ──spawns──▶ llama-server (CUDA | Metal | Vulkan | CPU)
                          │                          ▲ 127.0.0.1:<free port>, /v1/chat/completions
                          └─ engine 'local' ─────────┘
                             (BYOK OpenAI wire, no key, cost basis 'local')
models: <dataDir>/models/*.gguf   runtime: <dataDir>/llama/<backend>/
```

Design choices, and why:

- **The daemon spawns llama-server, not the Tauri shell.** It then inherits the Windows job object (`tie_to_this_process`, `lib.rs:867`) and dies with the app. See lessons.md, "A release is not verified until something installs it": **llama-server is a third process holding DLLs open**, so `stop_daemon_for_update` must stop it too, and `verify.mjs` must check that.
- **A new engine value `local`, reusing the BYOK OpenAI path** — not a third BYOK vendor. It needs different auth (sidecar health, no key), different defaults (local model policy) and a different cost basis, and those are exactly the three places BYOK would need `if (local)` branches. A thin engine that composes the BYOK wire keeps BYOK's `never metered` rule untouched.
- **Runtime and models live in the data dir, never `resourceDir()`** (same reason as `voice/model.ts`: the updater overwrites resources).
- **Downloaded once, then offline.** The installer stays its current size; turning on Local downloads the right runtime build (~0.2–0.6 GB) and one model (5–20 GB). An "import a .gguf from disk" path covers air-gapped machines.
- **Ollama is a fallback, not the default.** If the person already runs Ollama, detect `localhost:11434` and offer to use it. Shipping our own llama-server avoids a second daemon and a second model store we don't control.
- **Skip NIM.** WSL2-only on Windows, no Mac, separate install.

Models to offer (verified 2026-10-16; re-check before shipping):

| VRAM | Default | Alternative | Notes |
|---|---|---|---|
| 24 GB | Qwen3.8-27B Q4_K_M (17.1 GB, Apache-2.0) | Nemotron 3 Nano 30B-A3B | Use Q5 if it fits — Q4 tool formatting degrades on long runs |
| 12–16 GB | Gemma 4 12B | Qwen3.8-27B Q3 (13.4 GB, ~73K ctx) | |
| 8 GB | Qwen 3.5 9B | Nemotron 3 Nano 4B | |
| Mac (unified memory) | same table by RAM | | Metal build |

Nemotron is under the NVIDIA Open Model License: commercial use and redistribution are fine, but we must ship the license text and the NOTICE line "Licensed by NVIDIA Corporation under the NVIDIA Nemotron Model License." Devstral Small 2's Hub metadata says "other" — confirm the license before offering it.

---

## Phases

### Phase 0 — Spike: does it actually work? (1 day, on the 3090 machine)
- [ ] Run llama-server (CUDA, `--jinja`) with Qwen3.8-27B and Nemotron 3 Nano 30B
- [ ] Point the current app at it through BYOK (OpenAI vendor, base URL, dummy key) — no code changes
- [ ] Run 20 real tasks from existing threads: tables, routines, shell in a repo, file edits, delegation
- [ ] Record per model: tool-call success rate, tokens/sec, where it fails
- **Gate:** if neither model completes ~70% of tasks, stop and re-plan (the right answer may be "local for chat and simple tools, cloud for coding")

### Phase 1 — The `local` engine
- [ ] `RuntimeEngine` gets `'local'` (`core/runtime.ts:26`), `createRuntime` and `describeEngine` handle it, `SELECTABLE_ENGINES` lists it
- [ ] `auth()` = sidecar health check; no key; never shows the sign-in gate when the engine is `local`
- [ ] `CostBasis` gets `'local'` (true $0); `CostLabel`, RunView and Spend say "Local · free"
- [ ] Local default model policy (primary/light/heavy all point at the installed model); agents with cloud model ids get mapped, not broken
- [ ] Tests: offline auth, cost label, policy mapping

### Phase 2 — Sidecar runtime
- [ ] Hardware detection: NVIDIA (`nvidia-smi` VRAM + driver), Apple Silicon (RAM), else Vulkan, else CPU
- [ ] Download the matching llama.cpp release build into `<dataDir>/llama/<backend>/`, verify SHA-256, macOS sign/notarize path (`sign-macos-resources.mjs`)
- [ ] Daemon spawns it on a free 127.0.0.1 port, restarts on crash, stops on shutdown and **before update**; logs to its own file
- [ ] `verify.mjs` checks the update path stops llama-server (lesson #1)
- [ ] Detect an existing Ollama and offer it

### Phase 3 — Model manager (Settings → Local)
- [ ] Recommend one model for this machine; show size, license, speed estimate
- [ ] Resumable download with SHA-256 check; import a .gguf from disk
- [ ] Remove a model; show disk use
- [ ] Ship license/NOTICE text for every model offered

### Phase 4 — Make tool calling hold up on smaller models
- [ ] Send a tool subset: built-ins + only the tools relevant to the agent, capped (e.g. 30), not all ~90
- [ ] Set `max_tokens`; send sampling settings per model (Nemotron: temp 0.6, top_p 0.95)
- [ ] Recover tool calls the model wrote as text; surface unparseable args as a tool error the model can retry, not a silent `{}`
- [ ] Drop `tool_choice:'none'` on wrap-up for local; estimate tokens when no usage frame arrives
- [ ] Re-run the Phase 0 task set; must beat Phase 0

### Phase 5 — Offline mode, said out loud
- [ ] Detect "no network" and show an Offline badge
- [ ] Network-only tools (web, wallet/x402, connectors, Gateway extras) report "needs internet" to the agent and person instead of failing obscurely
- [ ] Voice: include its model in the Local download so it works offline too
- [ ] npx connectors: say clearly they need one online first start

### Phase 6 — Prove it
- [ ] Windows 3090 box, network cable out: fresh launch → local agent → table edit, routine, repo shell task, voice
- [ ] Mac (Apple Silicon) same run
- [ ] Install an update over a running local model; confirm no locked-DLL failure
- [ ] Release notes, then the X/LinkedIn builder post — no fake Jensen quote

---

## Decisions needed from Brandon

1. **Money.** The app is "the way in" to the Gateway — every run is metered traffic. Local runs earn nothing. Options: (a) local free for everyone (privacy/offline as a selling point, Gateway stays the default and handles hard tasks), (b) local is a paid-plan feature, (c) hybrid: agents can be set to "local first, cloud when stuck" through Nex. Recommendation: (a) now, (c) later.
2. **Download or bundle the runtime?** Recommendation: download on first enable (installer stays small); an offline installer can come later for enterprise.
3. **Default model on a 24 GB card:** Qwen3.8-27B (strongest coder, Apache-2.0) or Nemotron (NVIDIA brand, NOTICE required). Recommendation: Qwen default, Nemotron offered, decided by Phase 0 numbers.

## Review
_(filled in when work ships)_
