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
