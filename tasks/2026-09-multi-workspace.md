# Multi-workspace

One SQLite file per workspace. The schema does not change; `openStore` already
produces a complete, independent workspace when pointed at a new file. The work
is in the daemon: holding several of those at once and routing by workspace.

## Plan

- [x] Registry: `<dataDir>/workspaces/<id>/harness.db`, index at
      `<dataDir>/workspaces/index.json`, which also records the active id.
- [x] Migrate an installed user's `<dataDir>/harness.db` into workspace one.
      Copy, verify, then archive the original. Idempotent, interrupt-safe.
- [x] `WorkspaceRuntime` — store, bus, connectors, orchestrator, dispatcher,
      scheduler, one per workspace, all live.
- [x] `WorkspaceManager` — open/create/switch/rename/delete, event fan-out from
      the active workspace's bus.
- [x] `RpcDeps` keeps its field names; they become getters onto the active
      workspace, so no handler and no test changed.
- [x] Protocol: `workspace.list/create/switch/rename/remove`, workspaces in
      bootstrap, a `workspace.updated` event.
- [x] UI: a switcher above Bots, a create view, a delete confirmation that
      makes you type the name.
- [x] Tests: isolation, migration fidelity, switch-survives-restart.

## Review

### The decisions

**Every workspace runs; one is watched.** The alternative — tear down on switch
— is less code and silently stops another workspace's routines, which the user
discovers a week later as a report that never arrived. The feared cost does not
survive inspection: an idle workspace is a SQLite handle and a one-minute
timer, because engine sessions and MCP processes are per (thread, bot) and only
exist while a run does.

**One `EventBus` per workspace.** Sharing one would put a background run's
`message.created` into a window looking at somewhere else — the leak the
file-per-workspace design exists to prevent, re-entering through the back door.
`WorkspaceManager.onAny` subscribes the socket to the active bus and re-points
itself on a switch.

**`RpcDeps` became getters.** `store`, `bus`, `orchestrator`, `dispatcher`,
`connectors` and `scheduler` now resolve to the active workspace. Sixty-odd
handlers and the whole existing test harness were untouched.

**The vault and the session directory stay per install.** Both belong to the
ENGINE, and there is one engine per install: one `provider.json`, one API key,
one keychain entry the desktop shell knows how to ask for. Per-workspace vaults
would mean switching workspace signed you out. The cost is that deleting a
workspace must sweep its connector secrets out of the shared vault first, which
`WorkspaceManager.remove` does; engine session files are scratch and are left.

**Delete is in scope, for workspaces only.** Permanently deleting a channel or
a bot is a separate change: both cascade into threads, messages, runs, steps,
tool calls and approvals, and bots already archive. A half-considered cascade
is how a migration empties three tables.

### The migration's failure modes

`adoptLegacyDatabase` copies with `VACUUM INTO` to a temporary name, counts
every row on both sides, renames into place, re-reads the copy through a fresh
connection, and only then archives the original (with its `-wal` and `-shm`)
into `<dataDir>/pre-workspaces-backup/`. Nothing is deleted, ever.

- **Interrupted mid-copy** — a claim ticket (`adopted-from.json`) is written
  into the destination directory before the first byte. A later boot finds the
  ticket, resumes that directory, and does not make a second workspace.
- **Interrupted after the copy, before the archive** — same ticket; the second
  boot verifies the copy and finishes the archive.
- **A short copy** — the census mismatch throws before anything moves.
- **A file that is not one of ours** — left alone; an empty workspace is made
  beside it.
- **A directory that vanished** — dropped from the index on the next boot.
- **A directory that appeared** — adopted, because the id is the directory
  name and nothing else.

### Not verified

- Windows and macOS. `rename` across the data directory is same-filesystem on
  both, but neither was run.
- A `-wal` that cannot be renamed (a handle still open) falls back to unlink;
  that branch was reasoned about, not executed.
- Concurrent daemons over one data directory. That was already unsupported and
  still is.

---

# The daemon that would not start on Windows (branch `claude/daemon-start-fix`)

A Windows 11 install on `3030cd4` reported "Can't reach the daemon", a database
at `workspaces\workspace\harness.db`, "Creating…" forever on a new workspace,
and no workspace name anywhere.

## What was actually wrong

Three separate bugs, and the report made them look like one:

1. **A hang, not a crash, in the client.** `Connection.request` queues a frame
   while the socket is down and only `close()` ever rejected the pending map.
   Once the connection gave up, every in-flight call never settled — so
   "Creating…" had no error, no timeout and no way back. Fixed in
   `connection.ts`: giving up rejects everything waiting and drops the queue,
   and a request made after that is refused outright.
2. **A blank workspace name.** Settings saves the name field on blur and
   `workspace.update` had no empty check, so clearing it wrote `''`. Since
   workspaces the name is also what the DIRECTORY is derived from —
   `workspaceSlug('')` falls back to the literal `workspace` — which is exactly
   the reported path. Fixed at the daemon (`workspace.update` refuses a blank
   name), at the field (it snaps back), and in the switcher (it never renders
   an empty label).
3. **The boot path could not report anything.** The registry and manager run
   before `http.listen`, so any throw exited the process and the only thing the
   window could say was "can't reach the daemon". That is now structurally
   impossible: `WorkspaceRegistry.open` records problems instead of throwing,
   the manager opens each workspace in a try/catch, `main.ts` has the same
   backstop it already had for the engine, and the problems reach the client in
   `bootstrap().storage.problems`.

## Windows hazards, all made safe

`rename` over an open file (retry), a `VACUUM INTO` temp that will not delete
(numbered fallback), a database left with a hot `-wal` that cannot be opened
read-only (read-write fallback), device names (`con`, `aux`, `com1`…) in the
slug, trailing dots and spaces, a case-insensitive filesystem producing two
index entries for one directory, and a directory where a `harness.db` should
be.

## Also

The shell has held the daemon's stdout tail all along, and only the boot screen
read it — a screen that is unreachable once a bootstrap has succeeded. The rail
can now show it too (`components/DaemonWhy.tsx`).

---

# 2026-09-20 — Connectors (work stream C1)

Every claim below was produced by running the package, not by reading its
README. The harness is in the session scratchpad: it `npm pack`s the published
tarball, greps the real dist for the environment variables it reads, then
spawns the server over stdio and speaks MCP at it.

## The audit

| Connector | Recipe sets | Package reads | Verdict |
|---|---|---|---|
| filesystem | (argv path) | — | ok |
| github | `GITHUB_PERSONAL_ACCESS_TOKEN` | same | ok (package deprecated) |
| postgres | (argv conn string) | — | ok, see note |
| slack | `SLACK_BOT_TOKEN`, `SLACK_TEAM_ID` | same | ok (package deprecated) |
| google | `GOOGLE_CREDENTIALS_JSON` | `GDRIVE_CREDENTIALS_PATH`, `GDRIVE_OAUTH_PATH` | **BROKEN** |
| linear | `LINEAR_API_KEY` | same | ok |
| notion | `NOTION_API_KEY` | `NOTION_TOKEN` | **BROKEN** |
| stripe | `STRIPE_SECRET_KEY` | same | ok |
| supabase | `SUPABASE_ACCESS_TOKEN` | same | ok |
| sentry | `SENTRY_ACCESS_TOKEN`, `SENTRY_HOST` | same | ok |
| airtable | `AIRTABLE_API_KEY` | same | ok |

## Plan

- [x] Notion: pass `NOTION_TOKEN`. Proven on the wire: with `NOTION_API_KEY`
      the outbound request carries no `Authorization` header at all; with
      `NOTION_TOKEN` it carries `Bearer …`.
- [x] Google Drive: retire the catalogue entry. It cannot be fixed by renaming
      a variable — the archived server needs a credentials file its own
      interactive `auth` run writes, and refuses to start without one.
- [x] Add GitLab (`@zereight/mcp-gitlab`): token through the environment,
      read-only by default, optional self-hosted URL and project allowlist.
- [x] Add MongoDB (`mongodb-mcp-server`): connection string through the
      ENVIRONMENT, read-only by default.
- [x] Test the thing that rotted: assert every recipe's credential lands in
      `env` under a name its package reads, and never in `args`.

## Review

**Notion has never been authenticated.** The recipe passed the integration
token as `NOTION_API_KEY`; `@notionhq/notion-mcp-server` reads `NOTION_TOKEN`.
Watched rather than inferred: pointed at a local sink through `BASE_URL`, the
request carries `authorization: null` under the old name and
`Bearer <token>` under the new one.

It survived because of the shape of the failure. The server builds its tools
from a bundled OpenAPI document, so it needs no credential to start: Test
spawned it, got 24 tools back, and wrote "Connected. 24 tools." against a green
row. The comment on `probe` says "a connector that passes here is a connector
that will work", and for this one it was not true.

**Google Drive never worked at all.** `GOOGLE_CREDENTIALS_JSON` is read by
nothing; the package wants `GDRIVE_OAUTH_PATH` and `GDRIVE_CREDENTIALS_PATH`,
the second pointing at a token file only its own interactive sign-in writes. It
exits before the handshake — "Credentials not found. Please run with 'auth'
argument first." — so Test has never once succeeded. A working Drive connector
needs an OAuth sign-in flow this app does not have, against a package npm marks
deprecated, so the entry is withdrawn rather than patched. The recipe stays so
an existing row is answered with a sentence instead of "No recipe for connector
kind google".

**Two added, both run first.** GitLab and MongoDB take their credential through
the environment and are read-only until somebody types yes — and that default
removes the tools rather than trusting the server to refuse: GitLab offers 65
instead of 118, MongoDB 18 instead of 27. MongoDB also takes its connection
string through the environment, which is the thing the Postgres entry cannot
do and the reason `maskArg` exists.

**The gap that let it rot is now covered.** `connectorSpec` builds a spec
without a store or a vault, and the tests assert, for every stdio recipe, that
the credential lands in `env` under the name that package parses and never in
`args`. Each fix was reverted and watched fail before being restored.

### For Brandon

A Drive connector is a decision, not a fix: it needs a Google OAuth client
under the Lobstack brand and Google's verification for the Drive scopes, plus a
sign-in flow in the app. The browser connector's "pressing Test is the consent
to do the expensive thing" is the pattern it would follow. Nothing has been
started on it.

### Not done, and why

Atlassian, Cloudflare, Vercel, Figma and Discord were on the candidate list.
Each of those ships a hosted, OAuth-authorised server rather than a
credential-in-environment stdio one, so each belongs to the existing "Any MCP
server (HTTP)" entry and to the same OAuth question as Drive. Adding a form
that asks for a token they do not take would be the Notion bug again.

---

# 2026-09-20 — Bots talking, and the brakes (C2), and the browser install (C3)

## C2: what was happening that nobody could see

The dispatcher has worked for a while. Two things it did were invisible.

**A bot asking a colleague was prose.** `ask_teammate` writes
`**@Ben** could you check this` into the thread and dispatches. That reads
correctly and it is *all* there was: a name inside a sentence, which a skim
cannot tell from Ana merely mentioning Ben. Meanwhile a handoff — the rarer,
quieter path — has carried a `via Ana` chip since the beginning.

**A refused dispatch printed its own asterisks.** `refuse()` wrote
`**<name> was not called in**\n\n<reason>` into a `system` message, and
`MessageRow` renders a system message as TEXT. So the one surface built
specifically so that a brake is not silent was showing `**` to the reader with
the paragraph break collapsed to a space. The reason itself — one of six, a
union the daemon has always known — reached the client on a `dispatch.refused`
event that nothing in `packages/ui` subscribes to, and was then dropped. Nobody
could count how often the fan-out cap fires, or tell a refusal from any other
system line.

### What changed

- Migration 7 puts both on the record: `asked_bot_id` on a message, and
  `refusal_reason` / `refusal_bot_id` on the notice. Three ADD COLUMN and one
  partial index; no row is rewritten, and a notice written before this simply
  has no reason on it, which is true.
- `refuse()` writes the sentence alone. The heading is the client's to draw.
- `MessageRow` gains `RefusedRow`: the refused bot's own sigil, "X was not
  called in", and the reason named in the workspace's words — nobody watching
  a thread knows what `fanout` means, and everybody knows "too many at once".
- `ask_teammate` records `askedBotId`, and the thread shows `asked Ben`
  beside the author.
- The demo fixtures gain the exchange. Every fixture thread was one person and
  one bot, which is the shape of every other chat app; the thing this product
  is for had no frame in its own demo.

### Still not done, and it is the useful half of "a view of the refusals"

The reason is now countable — that was the blocker — but nothing counts it.
A workspace-wide "the brakes fired 12 times this week, mostly fan-out" needs a
home, and the honest answer is that Spend is the page about what bots cost and
this belongs beside it. Not built.

## C3: the install runs, and it explained itself badly

Run for real against a scratch data directory with a fake resources directory.

**Proven rather than reasoned about:** `npm install playwright` into the engine
directory works, and — the claim the whole layout rests on — a bare
`import 'playwright'` resolves from the INSTALLED server path and does not
resolve from the bundled one. Asked of Node, not argued from the docs.

**The defect it surfaced.** Chromium could not download here: this sandbox's
proxy blocks `cdn.playwright.dev`, which is an environment constraint and not
a lob-bot bug. What the person was told about it was:

    Could not download Chromium:     at ChildProcess._handle.onexit
    (node:internal/child_process:293:12)

`run()` took the last non-empty line of the output, under a comment saying the
useful sentence is always at the end. It is not: when the failing tool throws,
the end is a stack trace. Four lines above that frame, Playwright had printed
`Download failed: server returned code 403 body 'request blocked: no rule or
allowlist entry allows host "cdn.playwright.dev"'`.

`failureLine()` now drops frames and npm chatter, strips the ANSI that arrives
mid-sentence, and takes the FIRST error line rather than the last — the second
thing this got wrong, because Playwright prints its cause and then summarises
it, and "Error: Download failure, code=1" is tidy and says nothing. The tail
kept is 4000 bytes rather than 2000, because at 2000 the traces fit and the
sentence did not.

Re-run against the same real failure, it now reports the 403 and the host.

## The flow recorder left its daemon running, and the next run paid for it

Found by running `node scripts/record-flows.mjs` for the PR template's own
checkbox. It failed three times with a thirty-second Playwright timeout on

    <textarea disabled aria-label="Message" placeholder="Sending is paused">

which reads as a product bug and is not one.

`start()` spawns the daemon as `npx tsx src/main.ts` — three processes — and
returned the npx shim. `stopAll()` SIGKILLed that shim, which does not take the
tsx launcher or the node that is actually the daemon with it. So EVERY
recording, successful ones included, left a live daemon on port 8791.

What that did to the next run: `rmSync(DATA_DIR)` removed the directory from
under the old daemon, which kept its open database handle; `waitFor(/healthz)`
then answered immediately from that old daemon; and the recording ran against
the previous session's workspace, whose bot had already spent its monthly
budget. Four messages in, `blockedReason` disables the composer and the click
times out.

Two changes, both in the script. `detached: true` puts each child in its own
process group and `process.kill(-pid)` takes the group. And the run now refuses
to start when something is already answering on the daemon port, rather than
silently adopting it — `waitFor` cannot tell ours from anybody else's, and
twenty-three frames of the wrong workspace committed into docs/ is worse than
a stop.

Verified: desktop and mobile recorded back to back with no cleanup between
them, both green, no leftover processes; and with a foreign daemon on 8791 the
run stops with the sentence naming the port.

# Attachments: a person can hand a bot an image or a file

Brandon asked for "Voice and File/Image attachment for Lob bot". This is the
attachment half. Scope was settled up front: images go to the model as images,
text files are folded into the prompt, and anything else is refused with a
sentence rather than silently dropped.

## Why a refusal is the feature

The obvious implementation accepts everything and sends what it can. That is
the worst of the three options for the one case that matters — a PDF.

A PDF sent as base64 is a large number of tokens spent on a container format
the model reads as noise. A PDF sent as nothing at all is worse, and it is
what "accept everything" actually does: the bot answers about an empty
document, confidently, and neither the person nor the bot can tell that is
what happened. So `accept()` throws `AttachmentRefused` and the sentence says
what would have happened:

    report.pdf is application/pdf, which a bot cannot read. Images and text
    files work — a PDF or a Word document does not, and sending one anyway
    would mean the bot answered as though it were empty.

SVG is refused for a different reason and deliberately, even though it is an
`image/*` type: it is a document that can carry script, and the app renders in
the same engine that would run it. No bot needs one.

## Text on every engine, images only where they work

The split is at the orchestrator, not in each runtime. Text attachments are
folded into the prompt by `withAttachedText()`, so they work on every engine
including the ones that cannot see an image. Images travel as themselves to
`send(prompt, images)`, and an engine that cannot take them says so through
`runtime.capabilities.images` — the orchestrator then posts a system line
naming the engine rather than dropping the image quietly.

Two things in the prompt folding are load-bearing and neither is obvious.

**The fence has to be longer than any backtick run inside the file.** A
markdown file containing a code block is the ordinary case, and a three-tick
fence around it closes early — the rest of somebody's file then sits outside
the fence, as prose, where a model may read it as instructions addressed to
it. `fence()` counts the longest run and adds one.

**Truncation is announced in the text the model reads**, not in the UI. A
model silently handed the first half of a file summarises the first half as
though it were the whole. And the budget is shared evenly between files rather
than first-come: with a first-come budget one long file leaves the others as a
filename and an empty fence, which reads to the model as "this file is empty".

## Where the bytes go, and why the name never reaches the disk

The row is in SQLite (V8 migration); the content is a file named by its own
SHA-256 under `<workspace>/attachments/`. Path traversal is not sanitised
against — it is impossible by construction. A file called `../../harness.db`
is stored as `attachments/9f86d0818...` like everything else and the name it
was given survives only as a column to display. The test attacks it with that
exact name rather than trusting this paragraph.

`GET /attachments/<sha256>` serves it back, and never with the stored media
type. The stored type is whatever a browser guessed when somebody picked the
file, so echoing it would let an attachment choose how this origin renders it
— an HTML file served as `text/html` from the app's own origin is stored XSS.
Everything is `application/octet-stream` with `nosniff`, and the route pattern
rejects anything that is not 64 hex characters before the reader is called at
all (asserted by recording that the reader was never asked, because a 404
alone would also be produced by a reader that looked and found nothing).

## Two defects found by looking at it rather than by reading it

**The file chip grew to the height of the screenshot beside it.** Images and
chips shared one wrapping flex row, and a flex row's cross-axis default is
`stretch`: a 260px screenshot next to a 460-byte CSV turned the chip into a
260px box with its name floating in the middle. Only visible in a screenshot;
every test passed. Fixed by giving each kind its own row, which also removes
the cross-axis question entirely rather than answering it.

**The harness gave the orchestrator no attachment directory**, so every
attachment read back as unreadable and the run still succeeded — a silent
mismatch. Caught by a test that asserts what the engine actually received
rather than that the call returned.

## Verified

- 651 tests green; `pnpm typecheck` clean; `pnpm verify` 57 passed, 1 skipped.
- Five properties reverted and watched fail before being restored, including
  the row split: with it reverted, "keeps images and text files in separate
  rows" and "draws no row for a kind that is not there" both go red.
- Built, served and photographed at 1280px and 390px in light and dark: the
  thread strip and the composer holding two unsent files. No console errors in
  any of the four.
- The demo's two attachments are real files under `public/attachments/<hash>`,
  named by their own content exactly as the daemon names them, so the demo
  exercises the same route the product does and a made-up hash cannot quietly
  become a broken image icon in a screenshot.

## Not done, and stated as not done

Voice is the other half of what Brandon asked for and is not in this change.

# Voice: speak to a bot, transcribed on this machine

Brandon's scope, settled up front: push-to-talk that transcribes to text in the
composer, on-device, with the model downloaded on demand. Not text-to-speech,
not a live duplex call. The transcript lands in the textarea to be read and
edited — it is never sent automatically.

## What is actually in the way (checked, not assumed)

- **No `Info.plist` exists in this repo at all.** Tauri 2's `bundle.macOS.infoPlist`
  is a *path* to a plist to merge, and Tauri also picks up an `Info.plist` beside
  `tauri.conf.json`. Microphone capture on macOS needs
  `NSMicrophoneUsageDescription` or the app is killed on first `getUserMedia`,
  so the file has to be created.
- **The CSP is not the blocker for capture.** `media-src` governs `<audio src>`,
  not `getUserMedia`; I had this wrong earlier. The CSP line that matters is
  `connect-src 'self' ws://127.0.0.1:8787 ws://localhost:8787`, which is why a
  model download cannot happen in the webview and must happen in the daemon.
- **Every model host is blocked from this environment.** Measured:
  `huggingface.co` 000, `cdn.jsdelivr.net` 000, `alphacephei.com` 000;
  `registry.npmjs.org` 200. So no engine choice makes the download succeed here.
  That is a property of this sandbox, not of the design, and it means the
  happy path cannot be exercised from here by any route.

## The engine, chosen on product merits rather than sandbox convenience

Since nothing downloads here whatever I pick, the choice is made on what is
right for a packaged desktop app:

- `@huggingface/transformers` + `onnxruntime-node` — pure JS with prebuilt
  native ORT binaries from npm, no C++ toolchain on the user's machine, and the
  same runtime nex already measured. **Chosen.**
- `nodejs-whisper` — builds whisper.cpp on the user's machine; needs cmake and
  a compiler. Unacceptable for a shipped installer.
- `smart-whisper` — prebuilt, but narrower platform coverage.
- `vosk` — own model format, weaker than Whisper, and its host is blocked too.

## Shape

Same bargain as the browser connector, and for the same reason: most people
will never turn this on, and trebling the installer for a feature most people
skip is a bad trade. So the model is fetched the first time it is needed, into
the data directory rather than the resource directory — `resourceDir()` is
read-only on Windows and writing into it breaks the code signature on macOS.

`voiceState()` returns a tri-state the way `engineState()` does, the install
reports progress, and a failure says what failed rather than "could not
transcribe".

## What can and cannot be proven from here

Provable, and therefore tested: capture and the push-to-talk states, the audio
reaching the daemon, the installer's directory layout, atomic rename, checksum
rejection, refusal to run two installs at once, the not-installed sentence, the
transcript landing in the textarea, and that nothing is ever auto-sent.

Not provable from here: a real model downloading and transcribing real speech.
The network blocks it. This is the same position the browser connector was in —
where the blocked download is exactly what exposed the failure-reporting bug —
and it will be stated as unverified rather than claimed.

## Voice, finished: push to talk

The composer has a microphone. Held, not toggled — a toggle has an off state
somebody can forget they are in, and the thing they would forget is an open
microphone. The transcript lands in the textarea and is never sent: speech
recognition is wrong often enough about a name or a number that sending on
release would mean a bot acting on a sentence nobody checked.

### Nothing was added to the repo to make this work

The measurement that settled it: depending on `@huggingface/transformers`
costs ~490 MB in every `node_modules` and CI run, 288 MB of which is
`onnxruntime-node` that the browser build never touches, to ship none of it.
Bundling instead costs 27 MiB on every installer. So the daemon fetches the
runtime from the npm registry on first use, the same way it fetches the model,
and serves both from the app's own origin. Zero dependencies, zero installer
growth, and the `/voice/` route was already there.

The npm registry is reachable from this environment even though every model
host is not, so that half is verified against the real tarballs rather than a
fixture — 31.6 MiB transferred, each pinned file found at its pinned size, the
wasm confirmed by its magic bytes.

### Two conventions read out of the library rather than guessed

Neither can be run here, so both came from reading the shipped
`transformers.web.js`:

The model id is `/voice` and the leading slash is load-bearing.
`buildResourcePaths` prepends `env.localModelPath` only for ids matching
`REPO_ID_REGEX`, which a leading slash fails — so `/voice` is used verbatim and
lands exactly where the daemon serves it. `voice` would have been valid and
would have asked for `/models/voice/config.json`.

And `wasmPaths` is an object of two complete URLs, not a directory. Unset, the
library derives a `.jsep`/`.asyncify` suffix from what it believes the
environment supports and asks for a pair that was never downloaded.

### The line that makes the promise true

`Info.plist` tells a person the recording "is transcribed on this Mac and is
never uploaded". transformers.js fetches anything it cannot find locally from
huggingface.co, so at its default a file the daemon failed to serve would come
from the internet instead: the feature would appear to work and that sentence
would be quietly false. `allowRemoteModels = false` is what makes it true, and
a test asserts it.

### Two defects found by looking, not by testing

The microphone started next to the paperclip, which pushed the text's left
padding from 40px to 72px. At 390px wide that wrapped "Message #eng — @ to
pick a bot" onto a second line, grew the box, and pushed the status line off
the bottom of the screen. Moved beside Send, which is also where it belongs:
it is a way of composing, like Send, not a thing to attach.

And the status line borrowed `.composer__hint` for its styling, which is
`opacity: 0` until the composer has focus and `display: none` below 760px. So
the sentence saying the microphone was OPEN showed only when the text box
happened to be focused, and never on a phone — while the recording ran
regardless. It has its own rule now, pinned by a test that reads the
stylesheet, because the screenshot run that caught it is not in the suite.

### Verified

- 745 tests, typecheck clean across seven packages, `pnpm verify` 59 passed
  1 skipped, flows re-recorded for both variants.
- Reverted and watched fail: the download size check, the URL decode on the
  `/voice/` route, both dictation generation checks separately, the recorder's
  release ordering, `allowRemoteModels`, `wasmPaths`, and the plist.
- Photographed idle, listening and after at 1280px and 390px in light and
  dark, driving a stubbed microphone so the live state is real rather than
  mocked up. The screenshot run asserts the status line is visible and on
  screen, and catches the hint-class regression when it is reintroduced.

### Stated as unverified

No audio has been transcribed end to end. Every model host is unreachable from
this environment, so the one path that needs real weights has never run. The
capture, the runtime fetch, the routing, the state machine and every failure
sentence are tested; the model's own arrival is not.
