# Performance: measuring it

The app measures how fast it is, on your computer, and keeps the numbers there.
Nothing is sent anywhere. This page says how to run the measurement and what
each number means. It is step 1 of "B2. Performance" in the plan: measure
first, then fix what the numbers show, then keep budgets.

## Run it

```sh
pnpm perf                 # measure, print a table, write perf/out/baseline.{json,md}
pnpm perf:check           # compare the last run with perf/budgets.json
pnpm perf:check --measure # measure, then compare
```

`pnpm perf` starts the app's real daemon with no window, on the mock engine,
in a throwaway data folder, and runs a fixed scenario: start several times
with a new data folder, start several times with the same one, connect, make
and open a workspace, make an agent, run 20 turns (plain answers, reads,
searches, and a write that needs an approval), then the requests an open
window makes (list conversations, open one, home, spend, approvals). It needs
no network, GPU or browser, and takes about a minute.

Options: `--turns=40`, `--launches=7`, `--port=8797`, `--daemon=source` (run
from source through tsx instead of the bundled daemon; slower to start, and
not comparable with the budgets), `--write-budgets` (record
`perf/budgets.json` from this run).

## The budgets, and why the check does not block anything

`perf/budgets.json` holds the first baseline and a limit for each number:
three times the measurement for times, half as much again for memory, a
quarter more for counts. `pnpm perf:check` exits 1 when a number is over its
limit.

**It is not part of `pnpm verify` or CI.** Times and memory depend on the
machine and on what else it is doing, and these budgets came from one Linux
container. Until there are numbers from the machines that matter (a low-end
Windows laptop, a Mac), a blocking check would fail for reasons that have
nothing to do with the change. Run it by hand before and after a change that
could affect speed. The counts (tools offered, characters sent, database
calls per turn) are the same on every machine and are the part to trust first.

When a change makes something faster or slower on purpose, record the budgets
again with `pnpm perf --write-budgets` and commit the file.

## What each number means

**Starting up.** A launch is a list of moments on the wall clock:

| Moment | What happened |
|---|---|
| `shell.launch` | The desktop app's own code began. |
| `shell.daemonSpawn` | The desktop app was about to start the daemon. |
| `daemon.processStart` | The daemon's process existed. |
| `daemon.mainStart` | The daemon's code was loaded. |
| `daemon.vaultOpen` | Settings were read and the vault was open. |
| `daemon.engineStarted` | The engine had started. |
| `daemon.workspacesOpen` | Every workspace's database was open and migrated. |
| `daemon.listening` | The port was bound; a window can connect. |
| `daemon.firstRpc` | The first request from a window had its answer. |
| `ui.firstPaint` | The window had drawn something. |
| `ui.interactive` | The window had its data and could be used. |

- *First launch* uses a new data folder: the database is created and every
  migration runs. *Later launch* is every day after that.
- *Process start to listening* is the daemon's own measurement. *Spawn to
  /healthz answering* is the script's stopwatch from outside, which also
  counts starting the process.
- The four indented rows split a later launch into its parts.
- *Daemon code size* is the bundled daemon. The whole file is loaded at
  every start.

The baseline script has no desktop shell and no window, so the two `shell.*`
and two `ui.*` moments are only filled in when the real app runs. The shell
passes its two times to the daemon as environment variables
(`HARNESS_SHELL_STARTED_MS`, `HARNESS_SHELL_SPAWN_MS`), and the window reports
its two with `perf.mark`. **Settings › Updates › Speed and memory** then shows
the whole launch ("Opened in 2.4 seconds") and the daemon's memory.

**Memory.** The daemon's, read every two seconds and when a run starts or
ends. *RSS* is everything the process holds; *JS heap* is the part JavaScript
objects use. The window's memory is not included.

**Per turn.** One turn is one message and the run that answers it.

- *Time to first token*: from the message being accepted to the first piece
  of the answer or of its reasoning. *Whole turn*: to the run finishing.
- The mock engine waits 40 ms between pieces to feel like a real stream, so
  most of a turn's time here is that wait. The two rows that show the app's
  own share are *first turn* (it opens the session and builds the tools) and
  *later turn with no tool first*.
- *Input tokens* are the mock engine's count: instructions, history and the
  message. It does not count tools.
- *Tools offered* is how many of the app's own tools the model is sent on
  every request, and *size as sent* is their names, descriptions and argument
  schemas in characters (about four to a token). Connectors add their tools on
  top; the baseline has none attached.
- *Database calls / time per turn*: store calls made by the turn, counted by
  the caller. A call made inside another call is not counted twice.

**Requests.** Average time for the daemon to answer a request, and how many
database calls it made. The tables printed under the main one list store
calls by total time and by slowest single call, named `repo.method`
(`messages.appendBody`), and requests by total time.

## Where it lives

| Part | File |
|---|---|
| The counters and the snapshot | `packages/core/src/perf.ts` |
| Timing every store call | `countCalls` in `packages/store/src/store.ts` |
| Timing every request; memory; the shell's times | `packages/server/src/perf.ts` |
| `perf.snapshot` and `perf.mark` | `packages/server/src/rpcPerf.ts` |
| A run's numbers | `perf.run*` calls in `packages/server/src/orchestrator.ts` |
| The window's two moments | `packages/ui/src/lib/launchMarks.ts` |
| The shell's two times | `epoch_ms` in `apps/desktop/src-tauri/src/lib.rs` |
| The scenario | `scripts/perf-baseline.mjs` |
| The comparison | `scripts/check-perf.mjs`, `scripts/perf-lib.mjs` |

The counters are always on. The cost is two clock reads and a few additions
per store call and per request. The snapshot holds names of the app's own
methods, counts and durations: no message text, no prompt, no SQL and no file
path. One line with the launch's durations is written to the daemon's own log.
