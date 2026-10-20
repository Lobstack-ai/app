# Lessons

Patterns worth not repeating. One entry per mistake that reached a user.

---

## A release is not verified until something installs it

**2026-09-21 — the update that could not overwrite its own files.**

v0.4.0 was verified end-to-end: every platform's manifest was fetched, every
payload downloaded, every signature checked. All of that passed, and the update
still failed for the first person who pressed the button, on a dialog that
offered to Abort the update or silently install a broken app.

The checks answered "does the updater serve the right bytes". Nobody asked "can
those bytes be written to disk on a machine where this app is already running",
which is the only question an installer exists to answer.

**The specific miss.** Lob Bot is two processes — `Lob Bot.exe` and a daemon at
`daemon\runtime\node.exe`. Three separate things all knew about the first and
none knew about the second:

- `tauri-plugin-updater` installs by calling `std::process::exit(0)`
  (plugins/updater/src/updater.rs:882), which runs no destructor and never
  reaches `RunEvent::Exit` — the one place the shell stopped its daemon.
- Tauri's NSIS template registers only `$INSTDIR\<mainbinary>.exe` with the
  Restart Manager, so the daemon was invisible to the installer's own check.
- Nothing made the daemon die with the shell, so a crash or an End Task left one
  running anyway.

**The rule.** For anything with a child process, write down what holds a file
open and check each holder against each thing that overwrites, deletes or
replaces files: the installer, the uninstaller, and the updater. A second
process is a second owner of every file it touches.

**The rule under that.** `std::process::exit` is not an exit path the app
controls. Any cleanup that only runs in a destructor, a `Drop`, or a framework
"on exit" event is cleanup that does not run when a dependency decides to exit
for you. If it must happen, make it the kernel's job — on Windows that is a job
object with `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`.

**What proving it looks like now.** `scripts/verify.mjs` checks all three fixes
by reading the files, because none of them can be exercised on a Linux box, and
`packages/ui/src/lib/platform.test.ts` asserts the *order* of download → stop →
install — a state-sequence test passed happily with the bug in place.

---

## Check the version of the dependency, not the documentation

Same session, caught before it shipped. Tauri grew
`plugin::Builder::on_cleanup_before_exit`, documented as the place to "release
OS resources such as child processes" — exactly this problem. It was written
against `dev`. This app pins tauri 2.11.5, where the hook does not exist and
`AppHandle::cleanup_before_exit` does not run plugin hooks at all
(tauri-2.11.5/src/app.rs:1108).

Reading `dev` on GitHub is reading the future. Read the version in `Cargo.lock`,
from `~/.cargo/registry/src`, and prefer a seam the app owns over a framework
hook whose behaviour changes between point releases.


---

## A version field nobody reads is worse than no version field

**2026-09-21 — `r.attachments is not iterable`, four times, over the wrong thread.**

A 0.4.x window was talking to a **0.3.1 daemon**. Confirmed by reading the
installed `daemon.mjs` off the machine, not inferred: its `threadView` returns
six lists where the window expects seven, because attachments landed in 0.4.0.

`protocolVersion` had been in the bootstrap since the first release. The daemon
sent it on every boot. **Nothing ever read it** — and it still said `1`, because
it was never bumped when `ThreadView` gained a required field. So the one number
whose entire job was to catch this said "compatible" on both sides.

**The rule.** A compatibility field is not done when it is sent. It is done when
something refuses to proceed on a mismatch, and when the value actually moves on
a breaking change. If neither is true, delete it — it is worse than nothing,
because it makes the check look like it already exists. `verify.mjs` now checks
that the window reads it.

**How it got in reach.** `spawn_daemon` attaches to whatever is already
listening on port 8787. That is a development affordance (`pnpm daemon`) and a
packaged build inherited it, so a stale install's daemon silently became the
backend for a new window. Same family as the orphaned-daemon bug above: a
process outliving the thing that owns it.

**Second rule, from the same bug.** `openThreadView` threw between
`#attachments.clear()` and its final `set()`, so the store kept the previous
thread's messages with `threadLoading` false — a window showing the wrong
conversation with no sign of failure. **Build the new state entirely, then swap
it in.** A function that mutates shared state before the part that can throw has
no failure mode that leaves things consistent.

---

## `child.kill()` does not kill what the child started

**2026-09-21 — the timeout that did nothing, caught by a test that nearly wasn't written.**

The `shell` tool's timeout looked right and was measured wrong. `child.kill('SIGKILL')`
signals the process we spawned — for `sh -c "npm test"` that is the shell, not the
test runner it forked. The orphan inherits the stdout pipe and keeps it open, so
`close` never fires and the call waits for the orphan to finish on its own.

Measured: a `sleep 5` with a **one-second** timeout was killed at 1.0s and returned
at **5.0s**. The `timedOut` flag was true, the exit code was right, and every
assertion about the *result* passed. Only elapsed time revealed it.

**The rule.** A timeout is a claim about wall-clock. Assert wall-clock. A test that
checks the flags a timeout sets will pass against a timeout that does not stop
anything, and the commands most likely to hang — watch modes, dev servers, test
runners waiting on a port — are precisely the ones that fork.

**The fix.** `spawn(..., { detached: true })` puts the child in its own process
group; `process.kill(-pid, 'SIGKILL')` takes the group. Windows has no process
group to signal, so `taskkill /T /F` takes the tree.

**Why it nearly got missed.** The first version of the test asserted `timedOut` and
`ok` and would have passed. It only failed because vitest's own 5s limit tripped —
an accident, not a design. The test now asserts `elapsed < 5000`, and there is a
second case whose hang is in a *grandchild*, which is the shape that actually bites.

---

## A field added to a domain type is a field somewhere else forgets

Adding `Bot.repoId` compiled everywhere. It was `packages/ui/src/lib/botPatch.test.ts`
— *"carries every field that is not identity or bookkeeping"* — that failed, because
the profile editor's patch is a hand-maintained field list and the new field was not
in it. Without that test the repository picker would have written to the draft, shown
as set, and been discarded on every save. That file's own comment says this already
happened once with `skillIds`.

**The rule.** Where a hand-maintained list mirrors a type, hold the list against the
type in a test. The compiler will not: a `Partial<T>` accepts a subset happily.

---

## A mapper is not a migration, and TypeScript will not tell you

**2026-09-22 — the columns that typechecked and stored nothing.**

Added `initiator` and `decided_by`, wrote the migration, added the fields to the
domain types, and updated `toRun`/`fromRun`/`toApproval`/`fromApproval`. Every
package typechecked. Three new tests failed with `expected 'person' to be
'routine'` — the column read its own DEFAULT on every row.

The prepared statements enumerate columns by hand:

```sql
INSERT INTO run (id, message_id, ..., routine_id)
VALUES (@id, @message_id, ..., @routine_id)
```

`fromRun` produced `initiator`; the INSERT never mentioned it, so better-sqlite3
ignored the extra key and the column took its default. The `UPDATE approval SET
state = ?, remember_rule = ?, ...` had the same hole for `decided_by`.

**The rule.** A new column touches **four** places, and the compiler covers only
two: the migration, the row interface, the mapper — and the SQL. Named
parameters make the fourth silent, because an unused `@key` is not an error.
After adding a column, write a test that **round-trips a non-default value**
through the repo. Asserting the field exists on the type proves nothing;
asserting it comes back as what you put in is the only check that reaches the
SQL.

**Why it nearly shipped.** Every other test passed, because every other test
used the default value. The three that caught it were the three written
specifically to prove the new behaviour — which is the argument for writing
those before believing the feature works.

---

## An affordance under a list moves; one in the heading does not

**2026-09-22 — "New bot" below the fold.**

The rail had a "New bot" button under the bot list and a "New channel" button
under the channel list. Both correct, both discoverable — at two bots. At nine,
the button that makes the tenth is the one control you have to scroll to find,
and its position depends on data rather than on layout.

**The rule.** An action that adds to a list belongs in that list's heading, not
after its rows. A heading is a fixed target; the end of a list is wherever the
data ends. Keep the empty state's own affordance — with nothing in the section,
the sentence saying so may as well be the way out of it — but do not let the
primary control drift.

Also: a bare `+` needs `aria-label`. A glyph-only button announces as nothing.

## 2026-09-26 — the score nobody could hear

The promo film shipped with music in it that was inaudible on every device
anybody would watch it on, and three separate checks said it was fine.

11. **A level is not a measurement of audibility.** `ffprobe` confirmed an AAC
    stream. `volumedetect` reported −27.4 dB mean. Both true. But 97.7% of the
    energy sat below 200 Hz and 0.7% above 300 Hz at −45 dBFS — a laptop
    speaker rolls off hard below ~300 Hz and a phone below ~500, so there was
    nothing up there for either to reproduce. The cause was writing the voices
    at 73/110/147 Hz and then lowpassing at ~900 Hz, which removed the
    harmonics that would have carried those pitches into the band a speaker
    actually emits. **Assert on what the output DOES, in the conditions it will
    meet — not on a number that correlates with it.** `score.mjs` now runs the
    mix through a two-pole highpass at 300 Hz and fails the build on what
    survives.
12. **Triangle waves are nearly sines.** 1/n² harmonics means a triangle at
    150 Hz puts almost nothing above 450 Hz. If a tone has to survive a small
    speaker it needs odd harmonics — blend a saw, or synthesise the partials.
13. **A measurement you have not checked against a second method is a number,
    not evidence.** The first version of the audibility check sampled discrete
    tones on a log sweep and disagreed with a proper band integration by a
    factor of twenty — it would have failed a good mix and passed a bad one.
    Checked against a scipy Butterworth before being trusted, and the two now
    agree within 2 dB.
14. **Re-encode, do not re-render.** Fixing the audio needed `-c:v copy` and a
    new `-map`, not another 389 seconds of frames. Worth remembering the next
    time only one stream is wrong.
15. **Whatever the uploader grabs IS the thumbnail.** The film opened with every
    beat at `opacity: 0` rising over 0.62s, so frame one was 247/255 mean
    luminance — a blank white page. X, LinkedIn and a bare `<video>` with no
    poster all grab the first frame, so that blank was the thumbnail everywhere
    the film appeared, while a perfectly good poster cut from `-ss DURATION-3`
    sat unused in the same directory. A sidecar `.jpg` nobody uploads is not a
    thumbnail. The opener is now `cold: true` — composed at full opacity on its
    own first frame — the poster is a copy of that same frame, and
    `record-promo.mjs` fails the build if the poster's luminance spread is under
    90. **Design the first frame as a still, because it will be seen as one.**
16. **Texture is not a tune.** The rejected score had no progression, no
    bassline, and no rhythm — three detuned drones, a swell, and a bell. It was
    in the right register by then and still not music, because "calm focus
    music" means something a person can follow, not an absence of silence. The
    replacement is an arrangement: 72 BPM, `Dm9 / G13 / Cmaj9 / Am9`, rootless
    voicings that move at most two notes per change, a bass that walks to the
    next root, and a swung sixteenth grid. **When a brief names a genre, deliver
    the genre's structure, not its mood.**
17. **Bad detector, not bad output.** An onset detector put the drums 47 ms off
    the grid, which would have been sloppy enough to hear. It was counting 440
    deliberately-random vinyl pops, bass attacks and piano onsets as drum hits.
    Bandpassing 40–95 Hz, where only the kick lives, put the same drums at
    **0.8 ms** sd. Lesson 13 again, from the other side: an alarming measurement
    gets the same scrutiny as a reassuring one before anything is changed on
    account of it.
18. **Licensing is a constraint to state, not to route around.** "Real lofi
    music" has an obvious cheap answer — pull a track off YouTube — and the
    copyright claim lands on the launch tweet. Said so plainly, offered the two
    honest options (compose it, or cut to a track he has rights to), and kept
    `--silent` working so a licensed track is a drop-in.
19. **Prose drifts away from code in both directions, and nothing catches it.**
    Settings told users that moving vault keys into the OS credential store was
    "real remaining work" while `keyring::Entry` had been the happy path since
    `lib.rs:559`. `docs/RELEASING.md` described the update manifest as carrying
    `notes` and the route never sent any. One apologised for a shipped feature;
    the other promised an absent one. **A settings pane does not get updated
    when the implementation does** — explain behaviour there, and keep the
    implementation in docs, where the person reading it wants it.
20. **Look at the screen.** Two defects this session were invisible in a diff
    and obvious in a screenshot: the repo panel's close button had markup and no
    CSS so it sat under the lede, and Settings grew a "This machine only" line
    eight pixels beneath a table row already reading `reachable: this machine
    only`. Both were caught by rendering in a real browser and measuring, which
    also produced the only honest number for the declutter (2510px → 1056px).
21. **Make the dangerous parameter required.** `specsFor` gained
    `profileScope` with no default, and the compiler found all three callers.
    Optional-with-a-fallback would have compiled everywhere and reintroduced
    the shared-cookie-jar bug at the first new call site. When a missing
    argument means a security property quietly stops holding, it is not
    optional.
22. **Realpath, not a string prefix.** `resolve()` collapses `..` and stops the
    obvious path escape. It does not stop a symlink inside the worktree
    pointing at `~/.ssh`, which resolves to a path that still starts with the
    root. Both sides get realpathed, because the root may itself be a symlink
    (macOS `/tmp`) and comparing a resolved path to an unresolved root fails on
    those machines every time. Break-tested: swapping in a prefix check fails
    four tests.
23. **A refusal is read by the model, so it is an oracle.** `readInside`
    deliberately does not say where a rejected path resolved to. Naming it
    hands a bot a working filesystem probe, one guess at a time.
24. **Build the new thing ON the old function, not instead of it.**
    `splitToolResult` calls `flattenToolResult` and subtracts, so that function
    stays byte-identical and its existing assertions become the regression
    guard for the change. The path that matters is the 99% of tool results with
    no image in them, and it is asserted to be unchanged.
25. **Parallel tool calls plus an interjected user message is a 400.** Every
    `tool_call_id` in a round must be answered before anything else appears.
    Tool images are therefore buffered and flushed after `Promise.all`, never
    pushed where they arrive. `toAnthropicMessages`'s `flushResults` already
    existed because this went wrong once; a comment saying so is not a guard,
    so there is now a test, with a negative case proving it discriminates.
26. **A file loaded by path cannot be bundled.** `new Worker(path)` needs a real
    file, so `extractWorker` gets the same sibling-bundle treatment as
    `browser-server.mjs`. This is the failure mode that works from source and
    breaks only in a shipped installer — so it was verified by running the
    packaging and driving the BUNDLED worker against a real PDF, not by
    reasoning about resolution order.
27. **Two tables beat one union with a `binary` member.** `attachment` is model
    input (`image | text`, forever); `artifact` is a file for a human (any
    type). Widening the union would have turned every filter over it into a
    place binary could leak into a prompt. Two tables makes it structural:
    nothing in the prompt path reads `artifact`, so there is no code path to
    get wrong. Asserted as a test, not left as a comment.
28. **A ticked box is not a shipped feature; a reachable call site is.**
    `netjail.ts` was 285 complete, well-tested lines -- including the
    `curl --noproxy '*'` bypass case, which is the hard one -- and had never
    been called in production, because `buildShellTool` only builds a jail when
    `allowNetwork` is passed and the one construction site did not pass it. So
    there was no egress allowlist on any platform while `todo.md` recorded the
    item as done. **No unit test could have caught it**: both halves worked
    perfectly in isolation and nothing joined them. The guard for that shape of
    bug is a wiring assertion -- verify reads the call site and checks the
    argument is there -- and it is now the pattern for anything whose value
    depends on being called from one specific place.
29. **Two lists that must agree will stop agreeing.** `INITIATORS` lived in the
    store as its own literal array, separate from the `Initiator` union in core,
    so adding `'event'` to the type did not add it there: an event run was
    written to the database correctly and read back as `'person'`, silently,
    because `toInitiator` falls back rather than throwing. It would have made
    "show me what happened while nobody was looking" quietly wrong about the one
    kind of run nobody is EVER looking at. Fixed by one declaration plus a
    compile-time assertion -- and the first version of that assertion was
    backwards and proved nothing, because a short list is still assignable to
    the wider union. The direction that works assigns the UNION to the list's
    member type. An assertion is not a guard until removing what it guards
    breaks the build.
30. **Say what a test cannot prove, next to the test.** Two cases in the event
    ingress: a test can prove a wrong signature is refused and cannot prove
    constant-time comparison; and a body-size test can prove an oversized body
    is refused with and without a `content-length` but cannot prove the refusal
    lands DURING the upload, because `fetch` buffers a small stream. Both
    properties are held by review. Writing that down beside the assertion is the
    difference between a reader trusting the right thing and a reader trusting
    the test name -- and it cost three attempts at a cleverer test to establish
    that the honest note was the answer.
31. **A stale doc is quoted back as fact, including by its own author.**
    `README.md` and `docs/PRODUCTION.md` both said the container image had never
    been built in CI, weeks after the `docker` job landed, and I repeated it in
    an analysis as a finding. `verify.mjs` was worse: `record('container image
    builds', false, ..., true)` -- hardcoded to skip on every machine forever,
    standing in for a question nobody was answering. A check that can never fail
    is not a check, and a claim about what CI does belongs in an assertion
    against the workflow file rather than in prose.
32. **Order of operations is a security property when the caller is a stranger.**
    The event route verifies an HMAC before anything touches the database,
    because that branch is reachable by anybody who can make a request -- so if
    it could write, a stranger could inflate counters and amplify a few request
    bytes into unbounded disk writes in somebody's workspace. Break-tested by
    moving the recording above the check: 13 tests red, including one whose whole
    assertion is "writes nothing at all". The same shape appears in
    `prompt.ts`'s approval order, and both are asserted rather than commented.
33. **An unattended path needs no attended mode, and adding one is the bug.**
    `Trigger` has no `unattended` flag: an event run is always unattended, and a
    switch to run one attended would be a button that turns off the safeguard the
    rest of the design rests on. The same reasoning kept a payload out of the
    prompt -- the ingress hands the bot an ADDRESS and never CONTENT, so an
    issue's own text reaches the model only by being fetched through a connector,
    where it arrives labelled untrusted, scanned, approved and recorded. Tested
    with a fixture whose title and body are injections, because that is what they
    would be.
34. **A round-trip test that uses null cannot catch a dropped column.**
    `writes every patchable bot field` existed precisely to catch an UPDATE that
    forgets a column -- and set `repoId: null`, the one value a forgotten column
    reads back. So `bot.insert` and `bot.updateAll` never wrote `repo_id`, every
    coding bot anybody bound shipped without its repository, and the suite was
    green. Four layers each looked right on its own (drawer, botPatch, RPC,
    orchestrator); the chain was never tested. Rule: a round-trip value must be
    distinguishable from the column's default, and a feature that crosses
    layers gets one test that goes in through the protocol and out through the
    behaviour a person would notice. Break-tested both.
35. **A class that styles the box cannot also be the wrapper.** The repo form
    used `<label class="field">` around a label, an input and a hint. `.field`
    IS the input style -- border, padding, sunken ground -- so the whole group
    rendered as one bordered slab with browser-default inputs inside it, inside
    a card with its own border. Nobody noticed because nothing could: the
    classes all existed. The convention is now written where `.stack` is
    defined, and `.stack` moved to base.css, since a form rule that lives in
    the drawer's stylesheet only works elsewhere by accident of bundling.
36. **"Doesn't adjust to the window" was a max-width without a margin.** Pages
    had `max-width: 1040px` and no auto margin on the element that also
    scrolled, so at 1920 the content hugged the rail with the right half empty
    and the scrollbar floated mid-screen. Only ever photographed at 1440, where
    it looked deliberate. The recorder takes `--width` now; a layout is known
    to work only at the widths it has been looked at.
37. **An undefined CSS variable is not an error, so it needs a test.**
    `--surface-wash` was used by two stylesheets and defined by none, for
    months: two hovers painted nothing and nothing could say so, because CSS
    resolves an unknown custom property to the initial value silently.
    `styles/hygiene.test.ts` fails on it now, and on a colour literal outside
    tokens.css.
38. **`--accent-ink` is text ON the accent, not text IN the accent colour.**
    Home's "All in Library" link and its "Working" status used it and rendered
    invisible on the page ground. The hygiene test cannot see this, because the
    token exists. The rule: before using a token, read its comment in
    tokens.css. The only way to catch this kind of bug was a screenshot in both
    themes.
39. **A layer above a layer needs a z-index above it.** The Select popover was
    at 60 and the file viewer at 80, so a select inside the viewer opened
    behind it: clickable, invisible, and no error anywhere. Every overlay that
    can contain a Select now sits under 100.
40. **Printing inherits the screen's colour scheme.** Charts and muted text
    printed in dark-theme colours, and the page margins were the dark canvas,
    because `color-scheme: dark` paints the canvas. The print root now pins
    paper tokens and `color-scheme: light`. To find this, render a real PDF and
    look at it.
41. **A migration test must pin the version it tests.** The v22 tests called
    `migrate(db)` and asserted `[22]`, so they broke the moment V23 existed.
    Write `migrate(db, MIGRATIONS.filter(m => m.version <= N))`.
42. **A side process the engine owns is reached by a side door, not by MCP.**
    The browser server talks to the engine over stdio, so the daemon has no
    handle on its page; the live view is a local socket the server opens with
    a token the daemon gave it. Anything the daemon needs from an MCP child
    (frames, screenshots) goes that way, and the token is the security.
43. **Measure a frame rate on distinct frames.** A heartbeat that re-sends the
    last frame makes any page "5 fps". The test counts distinct frames on a
    moving page.
44. **Say what could not be run.** Desktop drivers for macOS and Windows were
    written on Linux. They are tested for the scripts they build, not for
    what the OS does with them, and the PR and the spec say so in as many
    words.

45. **A cached session keeps the tools it opened with.** Brandon's Prospecting
    bot answered "I don't have access to the add_rows tool in this session"
    and handed him five rows to type in. Its delegated job had failed while
    planning, and planning runs with a narrow list; the live session stayed in
    the thread with that list and served the next run. Every reuse of
    something expensive (a session, a connection, a cache) must check that
    what it was built with still matches what the caller needs, and a bot
    that lacks a tool must say why and how to get it, never pass the job back
    to the person. (Fixed in 555d35f; the tooling audit is
    tasks/2026-10-02-bot-tooling.md.)
46. **Linux is case-sensitive; the release runners are not.** 0.11.1 and
    0.11.2 failed to build on macOS and Windows because
    `workflow/History.tsx` and `workflow/history.ts` sat side by side. Every
    check here runs on Linux, where those are two files; on a Mac or a PC
    `./History.js` found `history.ts`. Two hours went to guessing because
    nobody could read the runner's log from here. Now a failed release leg
    pushes its log to `ci-logs/<run>-<target>-failed`, pushing
    `release-rehearsal` rehearses all three platforms, and
    `lib/caseClash.test.ts` fails on any such pair. **Rehearse on all three
    platforms before tagging, and read the log before guessing.**
47. **The owner arrives with a caller too.** 0.11.3's terminal refused
    everyone, its owner included: "Only the person at this computer can open
    its terminal", said to the person at the computer. `rpcTerminal.ts` read
    "a caller is set" as "someone from elsewhere", but `wsServer.ts` stamps
    `caller ?? owner` on every connection, and the test that passed left
    `caller` out, a shape no real window ever sends. Every other owner check
    compared `kind` or `role`. **Test an access rule with the caller the
    server actually builds, through `dispatch`, and decide "remote" by
    `kind !== 'owner'`, never by presence.**
48. **"Do it with git" is a missing button.** A bot coded 22 files into a
    connected folder and the person found none of them: the work sat on
    `lob/<thread>` in a checkout beside the folder, by design, and the
    panel's only way on for a folder with no remote was a sentence telling
    them to merge it with git. Working beside the folder is right; ending the
    flow at a terminal is not. `repo.merge` is that step as a button, with
    git's own refusals as the safety. **When a flow's last step is an
    instruction rather than a control, it is unfinished.**
49. **A new block name can already be a global class.** The canvas's Code
    tab was built as BEM block `code` -- and `thread.css` has owned `.code`
    for months, as "a shared code block": monospace, `white-space: pre`,
    sunken ground, its own padding. Every class of the tab compiled, the
    hygiene test passed, and the first screenshot showed the empty state in
    monospace running off the right edge of the pane. Nothing reports a
    collision between two stylesheets, because to CSS it is not one. **Before
    naming a block, grep `^\.name\b` across every stylesheet**; the tab is
    `codetab` now. (Same family as 35: a class that styles a box cannot also
    be the name of something else.)
50. **A result the app cannot show is a result the model will fake.**
    Brandon's Higgsfield image came back as a CDN link inside JSON;
    `flattenToolResult` passed it on as text, the link did nothing when
    clicked, and the bot -- holding nothing it could show -- hand-wrote an SVG
    unicorn and called it the Higgsfield output. Two fixes, both needed: the
    daemon now brings connector media into the thread itself and tells the
    model the file's name (server/mediaCapture.ts), and the prompt forbids
    the substitute. A prompt rule alone would have left the person with a
    dead link; capture alone would have left the bot free to "improve" on
    it. **When a tool's output is something a person looks at, deliver it to
    the person, then tell the model what was delivered.**
51. **`target="_blank"` is a no-op in a webview.** WKWebView with no
    `on_new_window` handler drops the click (tauri-runtime-wry 2.12 installs
    none), so every `_blank` anchor in the desktop app was silent while every
    browser test passed. Links now route explicitly (lib/links.ts), and
    `installExternalLinks` sends any other `_blank` web link to the system
    browser. A link is verified when it is clicked inside the shell, not when
    the anchor renders.
52. **A bundled runtime is bundled for its children too.** The app shipped
    its own Node and pointed every connector at its own `npx` -- and every
    connector still died with "Connection closed" on a machine without Node.
    npx does not run a package; it installs it and runs the package's bin,
    a shim that looks for `node` on PATH, and on POSIX `npx` itself starts
    with `#!/usr/bin/env node`. The command was bundled; the thing the
    command runs was not. Reproduced with `node scripts/sweep-connectors.mjs
    --packaged --without-path-fix` (every connector: `/usr/bin/env: 'node':
    No such file or directory`); fixed by putting the bundled Node first on
    each stdio connector's PATH (`withBundledNode`). **When you ship a
    runtime, test on a machine that has only that runtime** -- which is what
    the `windows-connectors` CI job now is.
53. **A "safe" environment is also one with no network settings.** The MCP
    SDK gives a stdio child a short list of variables, and that list has no
    proxy and no extra certificate authority. On any network that routes
    through a proxy or inspects TLS, `npx` failed with
    SELF_SIGNED_CERT_IN_CHAIN inside the app while the same command worked
    in the person's own terminal -- and the error was on a stderr nothing
    read. **Two rules: pass a child the person's own network settings
    (`networkEnv`), and never discard a child's stderr** -- "Connection
    closed" is the symptom of every failure, so it diagnoses none of them.
54. **A bot that is not told what it can do will guess, and its guesses
    act.** 2026-10-11: asked to change the Lobstack repo with only a
    read-only connector and no repository bound, Product Engineer said
    "You're right!", decided "I have computer access which means I can use
    the terminal!", and clicked the Windows taskbar. Every step was a guess
    about its own access, and the only tool it could act with was the most
    dangerous one, because desktop control was offered by default. **Tell the
    model its access from the run's real state, with the one fix for each
    gap; offer the riskiest tool last and only on a yes; and check a click
    lands inside the window that was allowed, not just that an allowed app is
    in front.**
55. **"Kept for a downgrade" is a copy of the secret, and it outlives the
    reason.** 2026-10-17 security review: the shell moved the vault key into
    the OS credential store and deliberately left `vault.key` beside the
    vault so an older build could still read it. So every machine that had
    ever had the file kept both halves in the home directory, the keychain
    protected nothing, and the UI said "stored in your credential store" on
    all of them. **When a secret moves somewhere safer, the old copy is the
    vulnerability: re-encrypt under a key that exists only in the new place,
    prove the new place reads it back, then delete the old one -- and write
    the downgrade cost into the release notes instead of paying it in
    security.** Same review, same shape: an allowed `Origin` admitted a
    loopback socket as the owner, and only browsers cannot forge `Origin`.
    A check is only a control against the callers who cannot lie to it.
