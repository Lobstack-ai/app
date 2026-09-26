The mark, the name, and repositories where you actually need them.

## Lob Bot looks like Lob Bot

The icon work landed six commits after v0.4.10 was tagged, so until now nothing
you could install carried it. The tray icon on a Mac was a solid black square —
a filled tile handed to macOS as a template image, which is a format that means
"use my transparency", and there wasn't any. Both Windows installer panels still
showed an older mark. The Linux package described itself as "Desktop shell",
which is the default Cargo writes when nobody sets a description.

All three are fixed, and every icon in the app is now generated from one source
file, so the next one cannot drift on its own.

## It is called Lob Bot

An earlier change renamed the product to "LOB" across twelve files. It is
reverted here, pending a trademark search — there is a live US registration for
LOB in the same class. The rename never reached a release, so no installed copy
ever said it.

That leaves one thing worth knowing about, because it would have been ugly: the
Windows uninstall key is derived from the product name, so a renamed build would
have installed **beside** your existing one rather than over it. Two entries in
Add/Remove Programs, two daemons arguing over the same port, and an update that
looks like it worked while every shortcut still opens the old build. The
installer now retires any install under a previous name before it writes a new
one — it stops that copy, runs its uninstaller, and leaves your workspace
database where it is.

## Skills arrives with something in it

A new workspace used to open the Skills screen on an empty list, which tells you
nothing about what a skill is for. Four are installed now: writing a commit
message from a diff, triaging a red build, reviewing a change, and turning merged
work into release notes.

They are **bound to no bot**. A skill costs tokens on every turn of every bot
that carries it, so these sit there as examples until you give one to a bot on
purpose.

## Repositories moved to where the work is

A repository used to be a screen down the bottom of the sidebar, next to
Connectors and Spend. Adding one meant going there, then going to a bot's
profile to bind it, then going back to the conversation to find out whether it
cloned.

It is a chip in the thread header now. It says which repository the bot runs
commands in and whether that repository is actually ready — and if a clone
failed, it says so rather than leaving you to discover it when the bot declines
to run your tests. Click it to pick one, add one, or take it away, without
leaving the thread.

Nothing changed about what a repository *is*: still one per bot, still a
checkout of its own for every conversation, still every command waiting for you
to approve it.

## The sidebar folds

The seven rows at the bottom of the sidebar took about a third of it, all the
time, for places most people open once a week. They fold now, and the app
remembers whether you folded them.

**Approvals does not fold.** Its badge is the only ambient signal that a bot is
blocked waiting on you, and a fold that hid it would turn the one urgent row
into one you have to remember to check.

## Also

- Two contrast fixes in the dark theme: the red on an approval card, and the
  ⌘K label in the sidebar header, both of which sat under the accessible
  minimum.
- The clip, microphone and Send controls were four separately positioned boxes
  and had visibly drifted below the text line. They are one row now.
- The film on the Lob Bot page is recorded off the running product rather than
  generated: approvals with real diffs, a routine on its clock, a skill being
  installed, the spend ledger. Twenty-nine seconds, no cuts, no narration.
