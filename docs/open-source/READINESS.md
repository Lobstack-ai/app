# Open-source readiness: the Phase 0 audit (2026-11-22)

This is Phase 0 of the agent-OS plan (`claude/2026-11-22-lobstack-agent-os-plan.md`
in the project docs). Brandon decided on 2026-11-22 to open this repository
under **Apache-2.0 at Phase 5, not now**.

**Update, 2026-12-02.** Brandon decided the launch terms: **Apache-2.0**, the
**DCO** (not a CLA), and the **existing git history published as it is**. The
licence, the community files and the clean-out (L1–L3, L5, C1–C6, R1) landed
in one PR; the ticks in section 6 say what's done. Nothing here makes the
repository public: that is R7, a setting, on the day.

This file records what we found, what has to happen before launch, and where
each thing goes.

Short version:

- **No licence problem blocks Apache-2.0.** Every runtime npm package is
  permissive, except the GitHub Copilot CLI. Its own licence allows us to
  redistribute it, and the installer doesn't bundle it today.
- **No real secret is in the git history.** We found 21 hits in 750 commits
  across all 217 remote branches. Every one is a test fixture or placeholder.
- **Before launch:** clean out the internal plans, release notes and
  screenshots, confirm the one outside contributor's rights, delete the
  `ci-logs/*` and stale branches, and add the launch files (checklist in
  section 6).

Re-run the licence half any time with `node scripts/oss-audit.mjs`. It also runs
as phase `OSS` of `node scripts/verify.mjs`, `--quick` included.

---

## 1. Licence audit

### 1.1 npm, runtime (what the app ships)

Measured with `node scripts/oss-audit.mjs` on main at 15a77ed. It walks the
installed tree from every workspace package's `dependencies` and
`optionalDependencies`. `pnpm licenses list --prod` reports 284 packages and
misses optional platform packages, so the script does its own walk and finds
291.

| Licence | Packages | Notes |
|---|---:|---|
| MIT | 217 | |
| ISC | 43 | |
| BSD-3-Clause | 10 | |
| Apache-2.0 | 7 | `playwright-core`, `pdfjs-dist`, `typescript`, `@x402/core`, `@x402/evm`, `detect-libc`, `tunnel-agent` |
| MIT OR Apache-2.0 / Apache-2.0 OR MIT | 4 | the `@tauri-apps/*` JS packages |
| BSD-2-Clause | 1 | `json-schema-typed` |
| BSD-2-Clause OR MIT OR Apache-2.0 | 1 | `rc` |
| MIT OR WTFPL | 1 | `expand-template` |
| Unlicense | 1 | `robust-predicates` |
| MPL-2.0 OR Apache-2.0 | 1 | `dompurify`: we take it under Apache-2.0 |
| MIT, from the licence file | 1 | `khroma` (mermaid's colour library): no `license` field, and its `license` file is MIT |
| **Proprietary, redistributable** | 3 | `@github/copilot`, `@github/copilot-linux-x64`, `@github/copilot-linuxmusl-x64`, the Copilot CLI (section 2) |

**Copyleft at runtime: none.** GPL, AGPL and LGPL don't appear. MPL appears
only as an alternative.
**Unknown at runtime: none** (khroma resolved as above).
**Proprietary at runtime:** the Copilot CLI only.

### 1.2 npm, dev only (never shipped)

The tree has 129 dev-only packages. The only flagged ones are
`@img/sharp-libvips-linux-x64` and `-linuxmusl-x64` (**LGPL-3.0-or-later**).
They are sharp's native libvips, which the root `devDependencies` use for
icon generation (`scripts/gen-*`). They are not in the daemon bundle, the UI
bundle or the installer. LGPL dev tools are fine in an Apache-2.0 repo. Also
present: `caniuse-lite` (CC-BY-4.0, data) and `simple-icons` (CC0-1.0). The
icons it carries are trademarks of their owners.

`pnpm licenses list --dev` doesn't show the libvips packages. Use
`node scripts/oss-audit.mjs --dev`.

### 1.3 Rust crates (the Tauri shell)

`cargo metadata` lists 548 packages in `apps/desktop/src-tauri/Cargo.lock`, for
all target platforms. Almost all are `MIT OR Apache-2.0`, MIT, Apache-2.0,
Unicode-3.0, Zlib, ISC or BSD. The ones worth naming:

| Crate | Licence | Verdict |
|---|---|---|
| `cssparser`, `cssparser-macros`, `selectors`, `dtoa-short` (through tauri-utils' HTML handling) | MPL-2.0 | Fine. MPL is file-level copyleft: we can link it into an Apache-2.0 app. Our duty is to make the MPL source available (it's on crates.io, unmodified) and to include the notice. Covered by L4. |
| `option-ext` (through `dirs`) | MPL-2.0 | Same. |
| `r-efi` | MIT OR Apache-2.0 OR LGPL-2.1-or-later | Taken as MIT. |
| `harness-desktop` | none declared | This is our own crate. Set `license = "Apache-2.0"` in Cargo.toml at launch (L1). |

`oss-audit.mjs` doesn't check crates, because `cargo metadata` needs the
registry index, which means network on a fresh machine. Re-run it by hand when
Cargo.lock changes:

```
cd apps/desktop/src-tauri
cargo metadata --format-version 1 --locked \
  | jq -r '.packages[] | "\(.license // "UNKNOWN")\t\(.name)@\(.version)"' | sort | uniq -c
```

### 1.4 What the installer ships (Tauri bundle resources)

`tauri.conf.json` → `bundle.resources`:

- `workspace.json`: an empty path, written at build time. Nothing third-party.
- `resources/daemon/`, made by `scripts/package-daemon.mjs`:
  - `daemon.mjs`, `browser-server.mjs`, `builtin-server.mjs`: esbuild bundles
    of our code and our permissive runtime dependencies, **including the
    `@github/copilot-sdk` client (MIT)**. They don't include the Copilot CLI.
  - `node_modules/`: `better-sqlite3` (MIT, with SQLite, public domain),
    `@1password/sdk` and `sdk-core` (MIT), `@lydell/node-pty` (MIT),
    `playwright-core` (Apache-2.0, the driver only and no browser), and
    `mermaid` (MIT, one file plus its LICENSE). With `--with-copilot` it also
    holds the Copilot CLI. **Release builds don't pass that flag**: `release.yml`
    packages through `pnpm verify --phase=pkg`, which runs
    `package-daemon.mjs` with no arguments.
  - `runtime/`: the Node distribution (MIT, plus the notices of the libraries
    Node bundles) and **npm (Artistic-2.0)**. Artistic-2.0 allows redistributing
    unmodified copies. It isn't copyleft and is compatible with Apache-2.0.
  - `product.config.json`: ours.
- `icons/`, `installer/*.bmp`: Lobstack brand assets (section 3.3).
- The UI (`packages/ui/dist`): a Vite bundle of React, highlight.js, KaTeX,
  pdf.js, xterm, mermaid, dompurify and others, all permissive. It also holds
  the self-hosted fonts.

**A gap that exists today, open source or not:** permissive licences (MIT, BSD,
ISC, Apache) ask that their notice travels with every copy. Today the bundled
`daemon.mjs` and the UI bundle carry no combined notice file, and
`copyRuntime` doesn't copy Node's own `LICENSE`. Fix it before launch (L4):
generate `THIRD_PARTY_LICENSES.txt` at package time from
`oss-audit.mjs --json` plus each package's licence file, copy Node's LICENSE
into `runtime/`, and show the file in Settings › About.

The Docker image (`Dockerfile`, published on tags) copies the production
`node_modules` whole. It already ships the Copilot CLI's Linux build, with its
`LICENSE.md` inside the package directory. That meets the CLI licence's terms
(section 2).

### 1.5 Fonts

| File | Font | Licence |
|---|---|---|
| `packages/ui/public/fonts/geist-latin.woff2` | Geist (Vercel) | OFL-1.1 |
| `packages/ui/public/fonts/jetbrains-mono-400.woff2`, `-500.woff2` | JetBrains Mono (JetBrains) | OFL-1.1 |
| `packages/server/src/outputs/fonts.ts` (base64 of the same faces) | same | OFL-1.1 |

The OFL allows bundling and embedding. It asks that the copyright and the
licence text travel with the font. The repo has no OFL text today, so adding
it is part of L4. `oss-audit.mjs` fails on any font file under
`packages/ui/public/fonts` that it doesn't recognise.

---

## 2. The GitHub Copilot question, settled

**What ships under what licence** (read from `node_modules`, v1.0.82 / SDK 1.0.11):

| Package | What it is | Licence |
|---|---|---|
| `@github/copilot-sdk` | the JS client we import in `packages/runtime/src/copilot.ts` | **MIT** (package.json and README) |
| `@github/copilot` | a ~20 KB loader, `npm-loader.js` | **GitHub Copilot CLI License** (`LICENSE.md`; package.json says "SEE LICENSE IN LICENSE.md") |
| `@github/copilot-<os>-<arch>` (8 platforms) | the CLI itself, about 283 MB | **GitHub Copilot CLI License**, the same file |

**What the Copilot CLI License allows** (quoted in substance from `LICENSE.md`):

- Section 1: install and run copies, *and* "reproduce and redistribute
  unmodified copies of the Software as part of an application or service".
- Section 2, the conditions. We must:
  1. distribute it unmodified;
  2. ship it only as part of an app that does materially more than the CLI;
  3. never ship it standalone or as the main product;
  4. include a copy of the licence and keep its notices;
  5. license our app independently of it.

  The licence also says: *"Nothing in this License restricts your choice of
  license for your application or service, including distribution under an open
  source license."*
- Section 3: no modifying, no derivative works, no use of GitHub's marks beyond
  naming the software.
- Section 8: using it needs a GitHub account and a Copilot subscription, under
  GitHub's own terms. That is between each user and GitHub.

**Decision: yes.** An Apache-2.0 Lobstack can depend on `@github/copilot-sdk`
(MIT, no question) *and* redistribute the Copilot CLI, as long as:

- the CLI stays a separate, unmodified component;
- its `LICENSE.md` ships beside it;
- we say clearly that the CLI is **not** under Apache-2.0.

The Apache-2.0 grant covers our code only. The CLI is like any other
separately-licensed component we redistribute.

Three things to keep true:

1. **Don't re-sign or patch the CLI binary.** Signing a Mach-O binary changes
   its bytes, and that conflicts with "unmodified". Today
   `sign-macos-resources.mjs` only ever sees the CLI if someone builds with
   `--with-copilot`, which release builds don't. If we ever bundle it on
   macOS, check whether notarisation accepts GitHub's own signature first.
   Otherwise use the fallback.
2. **Say it in the README and the notice file:** "GitHub Copilot CLI, ©
   GitHub, under the GitHub Copilot CLI License, not covered by this
   project's licence."
3. **Separate from the software licence:** using *other people's* Copilot
   subscriptions commercially is a GitHub **service-terms** question (the
   existing README note). It doesn't change because the code is open.

### 2.1 The fallback (designed, not built, and mostly already there)

This is for the day the licence changes, for a lean installer, or for a fork
that doesn't want proprietary bits in its build. The app already works this
way by default:

- **Today (default):** the installer doesn't contain the CLI.
  `resolveCopilotCli` in `packages/runtime` looks in the global npm location
  (`npm i -g @github/copilot`, which the sign-in screen asks for), then on
  PATH. When there's no CLI, the daemon still starts and the Copilot sign-in
  says what's missing.

**Fetch on first use.** This is the one piece to build, if the bundle-free
path needs to work with no terminal:

1. Trigger: the person picks GitHub Copilot in Settings › AI Account (the
   existing screen) and no CLI resolves.
2. The existing sign-in card offers "Install GitHub Copilot CLI (about 280 MB
   on disk)". The card already exists; this only changes its wording.
3. Install with the bundled runtime's npm:
   `runtime/npm install --prefix <dataDir>/vendor/copilot @github/copilot@<pinned>`.
   The data dir is per-user and writable, and no admin rights are needed.
   npm verifies the registry integrity hash; we also pin the version in
   `product.config.json` (`copilotCliVersion`) so the SDK and the CLI never
   drift apart.
4. Add `<dataDir>/vendor/copilot/node_modules` as the first place
   `resolveCopilotCli` looks.
5. Updates: when the pinned version changes with an app update, reinstall on
   next use. Never update silently in the background.
6. Removal: Settings › AI Account › "Remove Copilot CLI" deletes the vendor
   folder.
7. Offline or behind a proxy: the npm error goes to the card in words, with the
   manual `npm i -g` command as the way out (what the card says today).

This keeps the CLI out of everything we distribute. It arrives from GitHub's
own registry package, which counts as the user installing it, so the
redistribution conditions don't even come up. **Recommendation:** keep the
current default (not bundled) for the desktop installer. Build fetch-on-first-use
only if onboarding data shows the `npm i -g` step losing people. The Docker
image can keep shipping it, under the conditions above.

---

## 3. Secret scan of the full history

- **Tools:** gitleaks v8.21.2 (`git --log-opts=--all`, default rules), plus a
  second regex pass over `git log -p --all` for private-key blocks, Tauri and
  minisign secret keys, `sk-ant-`, `sk-proj-`, AWS, Google, Slack, `ghp_` and
  `github_pat_`, Stripe `sk_live`/`rk_live`, `whsec_`, Resend keys and JWTs.
- **Scope:** every commit reachable from all refs. That's 750 non-merge commits
  across `main`, 217 remote branches (including 73 `ci-logs/*` branches) and the
  tags.
- **Values are redacted** to their first 4 characters.

| Commit | Path | Rule | Value | Verdict |
|---|---|---|---|---|
| 2e7bef54 | packages/browser/src/__fixtures__/challenges/recaptcha-wall.html | generic-api-key | `6Lfw…` | reCAPTCHA **site** key in a test fixture. Site keys are public by design. |
| 2e7bef54 | packages/server/src/providers.test.ts (×4) | generic-api-key | `BSAa…`, `tvly…`, `BSA_…`, `BSAk…` | Placeholders (contain `abc`/`123`, wrong length) |
| a11bed67 | packages/server/src/providers.test.ts | generic-api-key | `sk-t…` | Placeholder containing "test" |
| 1cbb4cb8, 70bf8d8d | packages/server/src/launchSecrets.test.ts | generic-api-key | `c2Vj…` | base64 of a word, test input |
| 6bdb3a5d | packages/browser/src/actions.test.ts | stripe-access-token | `sk_l…` | Fake: 29 characters, and a real Stripe secret key is 32 or 107 |
| 85ec0ae7 | packages/server/src/changes.test.ts | generic-api-key | `ghp_…` | Fake: 34 characters, and a real one is 40. Contains a sequence |
| 73b3478d | packages/server/src/harness.test.ts | generic-api-key | `sk-l…` | Placeholder with a sequence |
| 8bfe2a09 | packages/server/src/triggers/signatures.test.ts | generic-api-key | `whse…` | Contains "test" and "123" |
| 1dbff636 | packages/server/src/connectors/check.test.ts | generic-api-key | `MTAw…` | Discord-shaped, but the bot id decodes to a run of 1s and 0s: synthetic |
| 2d6c697c, da7447d3 | packages/ui/src/client/fixtures.ts | generic-api-key | `lsk_…` | UI fixture keys (`lsk_live_…_signed_in_…`) |
| 5fea5690, 8c87e300 | packages/core/src/relay/vectors.json, packages/core/scripts/relay-vectors.ts | generic-api-key | `JPcN…`, `HrU2…`, `56Nz…`, `q8pL…`, `cvx6…` | Test vectors for the relay crypto, derived from fixed test keys |
| several | scripts/sweep-connectors.mjs, server tests | regex: `xoxb-` | `xoxb…` | Slack-shaped placeholders (`T00000000` team) |
| b3604c0 | packages/server/src/connectors/catalog.ts | regex: private-key header | `BEGI…` | The field's **placeholder** text, not a key |

**Real secrets found: none, so there's nothing to rotate.** No `.env`, `.pem`,
`.p8`, `.p12` or keystore file has ever been committed (only `.env.example`).
The updater public key and endpoint come from CI variables
(`configure-updater.mjs`) and were never committed. The `ci-logs/*` build logs
contain runner paths and the "Developer ID Application" signing label, and no
key material.

Re-run before launch, since history keeps growing:

```
gitleaks git --log-opts="--all" --redact --no-banner .
```

---

## 4. What shouldn't go public: the cleanup table

"Move" means move to a private repo. The obvious home is a private
`Lobstack-ai/internal` repo, or the claude.ai project docs where the plans
already live.

**Done on 2026-12-02 (R1).** Everything marked "move" was deleted from the
tree; the private history and the project docs keep the copies. In detail:
`tasks/` (all of it, `lessons.md` included), eight of the ten `docs/specs/`
(the two protocol specs stay, edited for an outside reader), `docs/flows/`,
`docs/controls/`, the old `docs/*.png` with `docs/README.md` that described
them, `scripts/promo/` with `scripts/record-promo.mjs` and its `promo` scripts,
`START-HERE.md` (folded into CONTRIBUTING) and the `task.yml` issue template.
The release notes moved to `release-notes/vX.Y.Z.md`, because `release.yml`
uses the tag's file as the GitHub release body and `announce.yml` links it.
Recorder output (`docs/flows/`, `docs/controls/`, `docs/*.png`) is now
git-ignored. Code comments that cite a removed plan or spec by path were left
as they are.

| What | Where | How much | Proposal | Why |
|---|---|---|---|---|
| Internal plans and decisions | `tasks/*.md` (13 files, `todo.md` alone 1,300+ lines) | 13 | **Move.** Keep `tasks/lessons.md` only if rewritten as public engineering notes | Pricing, partner names, customer reasoning, unreleased plans |
| Product specs | `docs/specs/*.md` (agent-payments, earned-autonomy, phone-approvals, relay-protocol, shared-sync-protocol, shared-workspaces, trigger-inbox, trust-ux, bots-that-learn, agent-workspace) | 10 | **Split.** Keep the two protocol specs (`relay-protocol.md`, `shared-sync-protocol.md`), edited for an outside reader, because outside clients need them. Move the rest | Specs hold decisions with dates and names ("Decisions (Brandon, …)") and roadmap |
| Release notes | `RELEASE_NOTES_v*.md` at the root | 37 | **Move**, or fold into one `CHANGELOG.md`. The public changelog is already at lobstack.ai/docs/changelog | Clutter at the root. Some mention internal names |
| Screenshots and recorded flows | `docs/*.png` (12), `docs/flows/` (51 files, 8.3 MB), `docs/controls/` (19, 4.3 MB) | ~80 | **Keep `docs/readme/`** (the README uses it). **Delete** the old root `docs/*.png` (`p3-*`, `ui-*`, `verify-*`). **Move** `flows/` and `controls/` (they're review artefacts) | Size, and some show fixture data with realistic names |
| Promo tooling | `scripts/promo/` (PLAN.md, shots, update-0.11.x) | — | **Move** | Marketing plans and assets, not product |
| Windows notes | `START-HERE.md`, `scripts/scaffold/*.cmd` | — | **Keep**, and fold `START-HERE.md` into CONTRIBUTING | Useful to contributors |
| Evals | `docs/evals/*.md` | 2 | **Keep** | They show how safety is measured, which builds trust |
| Threat model, production notes | `docs/THREAT-MODEL.md`, `docs/PRODUCTION.md`, `docs/RELEASING.md` | 3 | **Keep.** Read once for anything operational (account names, secrets' names are fine) | Security transparency is the point |
| Personal names in code comments | "Brandon" in about 100 files under `packages/` (210 mentions); a collaborator's work email as a UI placeholder (`ShareDialog.tsx`) and in a test | — | **Keep the names in decisions if Brandon is fine with that; otherwise reword to "the founder" in one sweep.** Change the placeholder to `name@example.com` (a UI-text change, so it goes through the UI review) | Personal data |
| Git author emails | Two personal gmail addresses on 20 commits (the founder's and the contributor's) | — | **Brandon's call.** Public history keeps them. Only a history rewrite (or launching from a fresh squashed repo) removes them | Personal data |
| `ci-logs/*` branches | 73 remote branches of CI build logs | 73 | **Delete before going public.** Upload CI logs as workflow artifacts instead | Noise. Runner paths and signing labels |
| Stale work branches | 117 `claude/*` branches and about 25 others | ~140 | **Delete the merged ones before going public** | Noise, and old internal commit messages |
| Hard-coded lobstack.ai endpoints | see 4.1 | — | **Keep as defaults**, all overridable | They are the product's hosted services, which is the business model |
| `product.config.json` | root | 1 | **Keep.** It's the white-label seam, with no secrets. Document it in CONTRIBUTING as "a fork points these at its own services or removes them" | — |
| Brand assets | `apps/desktop/src-tauri/icons/`, `installer/*.bmp`, `packages/ui/public/brand/`, `docs/readme/lobstack-mark*.png`, `scripts/render-brand-art.mjs` | — | **Keep in the repo, outside Apache-2.0.** The trademark policy (L3) says the name and the L mark aren't licensed, and that forks must rebrand | Apache-2.0 §6 already excludes trademarks. The policy says it plainly |
| Third-party brand marks | `scripts/brand-svgs/*.svg` (30), `developer-icons`, `simple-icons` | — | **Keep.** They're openly licensed sets with sources in `scripts/brand-svgs/README.md`, used nominatively | — |
| Updater public key | CI variable `TAURI_UPDATER_PUBKEY`, never committed | — | **Keep as is.** Public keys are fine; the private key stays in CI secrets | — |
| `LICENSE` | root, proprietary since 9a13979 (2026-10-03) | 1 | **Replace with Apache-2.0 at Phase 5** (L1). Versions up to 0.11.3 were already Apache-2.0 | — |
| Outside contributions | 5 commits by Mian Maaz Ullah Khan (packaging/winget, packaging/homebrew, two server fixes, a validation doc), made while the repo was proprietary | 5 | **Get his written OK to relicense under Apache-2.0** (or confirm a contractor assignment covers it) | Only the copyright holder can relicense |

### 4.1 Hard-coded lobstack.ai endpoints (all stay as defaults)

| Endpoint | Used for | Where | Override |
|---|---|---|---|
| `https://lobstack.ai` (→ www) | Lobstack API / Gateway base, device sign-in | `packages/runtime/src/lobstack.ts` | `LOBSTACK_BASE_URL` |
| `https://www.lobstack.ai/api/gateway/v1` (+ `/search`) | model calls, web search when signed in | `runtime/lobstack.ts`, `runtime/runFinish.ts`, `browser/web.ts`, `server/providers.ts`, `server/rpc.ts`, `ui/ProviderPanel.tsx` | the base URL |
| `https://www.lobstack.ai` | OAuth relay for GitHub, Slack, Notion and Linear | `product.config.json` → `oauthRelay` | product config; remove it to leave token fields only |
| `https://www.lobstack.ai/oauth/mcp/callback` | MCP OAuth redirect | `core/protocol.ts`, `server/connectors/mcpAuth.ts`, `server/httpServer.ts` | follows the relay |
| `https://www.lobstack.ai/api/reports` | "Send report" (only after the person presses Send) | `product.config.json` → `reportUrl` | product config |
| `https://www.lobstack.ai/api/funnel/first-answer` | anonymous first-answer timing, off until switched on | `product.config.json` → `funnelUrl` | product config |
| `https://www.lobstack.ai/approve/pair` | phone approval relay pairing | `core/relay/protocol.ts` | — (Team feature) |
| `https://www.lobstack.ai/api/download/app` | installers for winget and Homebrew | `packaging/*`, `release.yml`, `winget.yml` | release config |
| `https://lobstack.ai/bot` | the web fetcher's User-Agent info page | `browser/web.ts` | — |
| updater endpoint | auto-update feed | CI variable `HARNESS_UPDATE_ENDPOINT` | not committed; a fork builds with no updater |
| docs, dashboard, terms, privacy, pricing, status links | links in the UI and errors | UI and server strings | — |

A fork that removes these still runs on BYOK, Copilot or the mock engine.

---

## 5. Exceptions the audit script knows about

These live in `REVIEWED` in `scripts/oss-audit.mjs`. Each one pins the licence
string it was reviewed under:

- `@github/copilot` and `@github/copilot-<os>-<arch>`: "SEE LICENSE IN
  LICENSE.md", the GitHub Copilot CLI License (section 2).
- `khroma`: no field, and its licence file is MIT.

**Outside-agent adapters** (agent-OS Phase 1) are audited separately, from
their pinned lockfiles in `packages/runtime/src/adapters/<id>/lock.json`.
They aren't in the installer or this repo's `node_modules`. The app installs
them from those lockfiles onto the person's computer, on their yes, the first
time they pick that agent. `ADAPTER_REVIEWED` in `scripts/oss-audit.mjs`:

- `@anthropic-ai/claude-agent-sdk` ("SEE LICENSE IN README.md") and its
  `-<os>-<arch>[-musl]` builds ("SEE LICENSE IN LICENSE.md"): proprietary,
  © Anthropic PBC, under Anthropic's legal agreements. Lobstack never
  redistributes it; npm fetches it from the public registry for the person, who
  signs in under those terms. The adapter around it,
  `@agentclientprotocol/claude-agent-acp`, is Apache-2.0.
- `@github/copilot` and its builds, when Copilot CLI is set up the same way:
  the same review as above (section 2).

The ACP SDK itself (`@agentclientprotocol/sdk`, a runtime dependency) is
Apache-2.0 and needs no exception.

To add one: read the licence, add an entry with `why`, and mention it in this
file.

---

## 6. Launch checklist (Phase 5)

Do these in order. Each one is a PR unless it says "setting".

**Licence and notices**

- [x] **L1. Apache-2.0.** Replace `LICENSE` with the Apache-2.0 text and add a
      `NOTICE` ("Lobstack, Copyright 2026 Lobstack"). Set `"license":
      "Apache-2.0"` in every `package.json` and `license = "Apache-2.0"` in
      `Cargo.toml`. Rewrite the README's License section: Apache-2.0, with the
      Copilot CLI excepted.
- [x] **L2. Outside contributor sign-off.** A written OK from Mian Maaz Ullah
      Khan for his 5 commits, or the agreement that already assigns them.
      *Done: Brandon confirmed on 2026-12-02 that Maaz OK'd relicensing his
      commits under Apache-2.0.*
- [x] **L3. Trademark policy** (`TRADEMARKS.md`). "Lobstack" and the L mark
      are not licensed. Forks must change the name, the icons and
      `product.config.json`'s display name, bundle id and support URLs. Saying
      "compatible with Lobstack" or "based on Lobstack" is fine.
- [ ] **L4. Notices that travel with the binaries.** Generate
      `THIRD_PARTY_LICENSES.txt` in `package-daemon.mjs` and the UI build,
      from `oss-audit.mjs --json` plus each package's licence file, the OFL
      text for both fonts, Node's LICENSE, npm's Artistic-2.0, the Rust crates
      (MPL ones with a source link) and the Copilot CLI `LICENSE.md` when it's
      bundled. Show it in Settings › About (a small UI change, reviewed as
      one).
- [x] **L5. THIRD_PARTY_NOTICES.md is current.** It must list every file that
      holds Hermes Agent code copied in Phases 1–4.

**Community files**

- [x] **C1. CONTRIBUTING.md.** It exists. Rewrite it for outsiders: setup,
      `HARNESS_ENGINE=mock`, tests and `verify --quick`, the UI review rule,
      the commit style and the DCO sign-off (C5). Fold in `START-HERE.md`.
- [x] **C2. SECURITY.md.** It exists. Change "this repository is private" to
      public wording. Keep private reporting through GitHub security
      advisories, and add a response time you can keep alone (for example,
      "an answer within 3 working days").
- [x] **C3. CODE_OF_CONDUCT.md.** Contributor Covenant 2.1. Enforcement contact:
      a lobstack.ai address.
- [x] **C4. Issue templates.** `bug.yml`, `feature.yml` and `task.yml` exist.
      Keep `task.yml` for maintainers, or drop it (chores and release steps are
      internal work). Add a link to
      the Discord Guild in `config.yml`, and set `blank_issues_enabled: false`.
      *Done: `task.yml` dropped.*
- [x] **C5. DCO, not a CLA.** Recommended: the Developer Certificate of Origin
      (`git commit -s`, checked by the DCO GitHub App). It's lighter for
      contributors and normal for Apache-2.0. **The trade-off:** without a CLA
      you can't later relicense outside contributions under a non-open licence.
      If you want that door open (for an enterprise edition built from
      community code), use a CLA (CLA Assistant) instead. Decide this before the
      first outside PR is merged.
      *Decided 2026-12-02: DCO. CONTRIBUTING explains `git commit -s`; the PR
      template asks for it. Installing the DCO GitHub App is part of R5.*
- [x] **C6. PR template.** It exists. Add the DCO line and "no UI change
      without screenshots".

**Repository**

- [x] **R1. Clean-out PR.** Apply the table in section 4: move `tasks/` and
      most of `docs/specs/`, release notes, `docs/flows/`, `docs/controls/`,
      `scripts/promo/`, and delete the old root screenshots.
- [ ] **R2. Branches.** Delete the 73 `ci-logs/*` branches and the merged
      work branches. Change `release.yml` to upload logs as artifacts.
- [x] **R3. History decision (Brandon).** Either publish the history as it is
      (two personal emails and internal commit messages stay visible), or
      launch from a fresh repo with one squashed "initial public commit" and
      keep the private one for history.
      *Decided 2026-12-02: publish the history as it is.*
- [ ] **R4. Final scans.** `gitleaks git --log-opts=--all` on exactly what goes
      public. Re-read the threat model and the production notes.
- [ ] **R5. Settings.**
      - Turn on private vulnerability reporting, secret scanning with push
        protection, Dependabot alerts and CodeQL (it already runs).
      - Branch protection on `main`: PRs required, CI required, no force-push,
        and signed-off commits when using DCO.
      - Discussions on, pointing to the Guild.
      - Topics: `ai-agents`, `acp`, `mcp`, `desktop-app`, `tauri`.
      - Description and website.
      - Social preview image.
- [ ] **R6. Secrets in CI.** Check that workflows triggered by
      `pull_request` from forks can't read signing or release secrets.
      Today no workflow uses `pull_request_target`. `release.yml` runs on tags,
      on a manual dispatch and on a push to `release-rehearsal`, and all of
      those need write access. Keep it that way, and check that `ci.yml` (which
      runs on `pull_request`) never reads a signing secret.
- [ ] **R7. Make it public** (setting), after Brandon says yes on the day.
- [ ] **R8. Launch post and site page** (lobstack.ai repo, separate PR).
