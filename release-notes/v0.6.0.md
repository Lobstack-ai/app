Bots can be woken by things that happen somewhere else, they can split work
between them and wait for the answers, and a command a bot runs no longer reaches
the whole internet by default. Plus the thing that makes a schedule actually fire
when your laptop is shut.

## Your bots can keep working when your computer is off

Everything needed for this has existed for months — the daemon has never known a
window exists, it takes `--host` and serves the app from its own origin, and it
requires a token off loopback. Two things were missing. Nothing published a
container image, so the only way to get one was to clone the repository and build
it. And the app itself could only ever talk to the daemon on your own machine.

A release now publishes an image to GHCR, and **Settings → Runs on** points the
app at a daemon anywhere. The token goes into your operating system's credential
store, not a file. Nothing is saved until it has been checked: the address is
asked for `/healthz`, then a real connection is opened with the real token, so a
typo fails here rather than at the next launch.

**This is one daemon, not two syncing.** A workspace belongs to one daemon at a
time — that has always been true and still is. So the container holds the
workspace and this machine attaches to it; your local workspace stays where it is
and is simply not the one on screen. Settings says so rather than leaving it to be
discovered.

## A bot can react to something happening, not just to a clock

Routines fire on a schedule. **Triggers** fire when something happens: a CI run
goes red, an issue is assigned to you, a review is requested from you. Each one
gets a URL and a signing secret to paste into a GitHub webhook, runs in a thread
of its own, and reports there.

Two things are true of every trigger, both on purpose.

**A trigger is handed an address, never a story.** An issue's own title and body
are written by whoever opened the issue, and they never reach the bot through the
event — the trigger passes the issue's number and URL, and the bot goes and reads
it the way it reads anything else. So what a stranger wrote arrives marked as what
it is: untrusted, scanned, needing an approval, and recorded in the run's trace.
An event cannot become an instruction, because it never travels as text the model
is asked to follow.

**A trigger runs with nobody watching**, so it can read and report and nothing
else — no commands, no writes, no posting a file. That is the same rule routines
have and it is not a limitation to work around. To give a trigger more, save it
from a thread where the work already happened with you there; it inherits the
tools that actually succeeded in that thread, and nothing else.

Deliveries are listed per trigger, with what came of each one. Most say "not this
trigger's event", because a repository sends every kind of event to every webhook
it has — that is normal and not a fault.

**Limits, because a stranger controls how often deliveries arrive.** Six runs a
minute per trigger, ten a minute per bot, a hundred a day. A burst is dropped and
the app tells you once, not once per dropped delivery. These are separate from the
limits on bots talking to each other, deliberately: you replying to a bot is
consent for that conversation to continue, and it is not consent for somebody
else's webhook to keep firing.

**Only three kinds of event, and GitHub only.** That is the honest boundary. The
thing that decides whether an event matches is code we wrote and tested, not a
rule you can type, because that decision is what stands between an inbound request
and a bot doing something.

## A bot can split work between several colleagues and wait

There were two ways for a bot to involve another one and neither returned an
answer: `ask_teammate` speaks in the thread and tells the bot not to wait,
`handoff_to_bot` sends work away with no reply coming back. So a bot asked to
check three repositories checked all three itself, one after another, while three
colleagues sat idle.

`split_work` is the third way: several bots at once, each with its own instruction
and its own private thread, and every result in hand before the next turn. Each
piece reports its own outcome, so a partly failed split reads as partly failed
rather than as one verdict over the set.

**A colleague still working when the wait runs out is not stopped.** Its work is
real and lands in its own thread where you can read it, so the bot is told it is
still going and where to look, rather than having it killed to tidy up a turn.

## Commands no longer reach the whole internet by default

`npm test` runs whatever a postinstall script in a transitive dependency feels
like running, and approving the command is not the same as approving that. A
repository now carries a list of hosts its commands may reach, and new
repositories start with the package registries and nothing else.

**Existing repositories get the same list on upgrade.** If a build of yours needs
something not on it — an internal registry, a private API — the repository row in
the panel says what it can reach and you can widen it or turn it off.

**On Windows and macOS there is no jail and the app now says so**, under the
command that ran: *"no network jail on this machine — the command had full network
access."* It needs bubblewrap, which is Linux. This was already the case in every
previous release; what is new is that the product says it instead of a comment in
the source saying it. The container image now installs bubblewrap, so a daemon
running there does enforce the list.

Honest correction while we are here: this was written down as done some releases
ago and was not. The code was complete and tested and nothing ever called it.

## Skills can be edited

The Skills screen showed a skill's instructions as text you could read and not
change. The only way to correct one was to copy the file out, edit it elsewhere
and paste it back. You can edit it in place now.

**And its description, which was not editable anywhere.** That matters more than
it sounds: the description is what a bot matches on to decide whether a skill
applies, and a skill distilled from a thread is created without one — so every
distilled skill was inert until somebody did the copy-out-and-back dance.

There is also now a limit on how much of the prompt all of a bot's skills may take
together. There was a limit per skill and none on the total, so ten bound skills
could put 640,000 characters into every single turn. A skill that does not fit
keeps its name and description and says its instructions were cut, rather than
disappearing silently.

## Smaller

- **A saved routine remembers what actually happened.** It used to record which
  tools ran and nothing else — "browser/browser_navigate, browser/browser_click" —
  losing every URL, path and command, all of which were already in the database.
  It now keeps them. Not as a script to replay: the page references a click used
  are meaningless later, so they are left out rather than written down as though
  they meant something.
- **Templates start a bot with the skills its job needs.** A PR-review bot begins
  with the code-review skill instead of it sitting in the workspace attached to
  nothing. Four more templates: on-call, dependencies, a docs-versus-code check,
  and a standup written from real activity. Seventeen in all, and each now has its
  own mark in the picker instead of every card showing the same one.
- **A second message in a conversation can hand off again.** It could not: the
  limit on how many colleagues one turn may set going was being counted per
  conversation instead of per turn, so once three had been spent, that
  conversation could never hand off again — and the refusal blamed a rate limit
  for a count that had been full since the app started.
- **An event-started run is labelled as one** in the record of what happened while
  nobody was watching. It was being written down correctly and read back as though
  a person had started it.

## Upgrading

**Two database migrations run on first launch, and they are forward-only.** This
version opens a workspace made by an older one; an older version cannot open a
workspace once 0.6.0 has opened it. Your threads, bots, connectors and skills come
across and nothing is rewritten.

The network change is the one to know about: every existing repository gains the
default allowlist. On Windows and macOS that alters only what the app reports, and
commands run exactly as before. On Linux with bubblewrap installed it is enforced,
so a command that needs a host outside the list will say which host it could not
reach.

This build is **not code-signed** — checked, not assumed. Settings → Updates says
so and why.
