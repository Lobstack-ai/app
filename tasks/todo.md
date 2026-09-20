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
