# Repositories move into the chat; the rail footer folds — 2026-09-25

Brandon: *"reconfigure the UX for Repositories so they are able to be added
directly in bot chats and threads rather then being a side nav item; Also adapt
a UX to make the bottom menu collapsible."*

This is the spec both changes are built against.

## What a repository actually is here, which decides the design

`bot.repoId` — **one repo per bot, nullable** (`core/src/domain.ts:107`). Repos
themselves are **workspace-global** (`repo.workspace_id`, name unique per
workspace). A thread's involvement is **derived, never stored**: at run time the
orchestrator takes `bot.repoId` + `thread.id` and ensures a git worktree at
`<dataDir>/repos/<repoId>/wt/<threadId>` on branch `lob/<threadId>`
(`server/src/orchestrator.ts:1051-1077`). There is no repo column on a channel
or a thread and there is not going to be one.

So "add a repository in a chat" cannot mean *binding a repo to this thread*.
Nothing in the schema can hold that. It means: **the place you do the bot's
repo, without leaving the conversation you are doing it for.** The write is
still `bot.update { repoId }`. What changes is that you never go to a page.

This matters because the alternative — inventing a thread→repo binding — would
be a schema change, a second source of truth for which checkout a run uses, and
a way for a thread to disagree with its own bot about where `shell` runs.

## Where it goes

**A repo chip in the thread header**, between the channel chip and the spacer
(`components/Thread.tsx:375-376`). The header already holds the bot chip that
opens the bot drawer, so per-bot context is established there.

The chip shows the truth at a glance, because the state is the highest-value
thing on the old screen:

| bot.repoId | repo.state | chip |
|---|---|---|
| null | — | `+ Repository` |
| set | `pending` / `cloning` | `<name> · cloning` |
| set | `ready` | `<name>` |
| set | `error` | `<name> · failed` , in the danger tone |

Click opens `RepoPanel` inline — not a page, not a modal.

**It renders only when a bot is resolved.** `Thread.tsx:327-330` deliberately
leaves `bot` undefined in a non-DM channel with no messages yet, and in a
multi-bot channel `thread.botId` is close to meaningless because routing is by
`@mention`. A chip that claimed to be "this thread's repository" in a room with
four bots would be lying. No bot, no chip.

## RepoPanel — one component, two callers

Everything worth keeping from `views/Repos.tsx` moves into it:

- add by URL, with the optional token and the vault hint (that hint is
  load-bearing copy — it is the only place we say where the token goes)
- **Choose a folder…** + `detectLocalRepo`, the desktop happy path
- the repo rows with state and the **verbatim** git error
- refresh / try again, and remove with the "N bots work in it" warning

Callers: the thread chip, and `Drawer.tsx:347-358` — whose "Add a repository"
button currently navigates to `{ kind: 'repos' }` and would otherwise become a
button with no destination.

What does not move: the page furniture. `page__head`, the "Repositories" h1 and
subhead, the two `section.block` wrappers, and both empty states telling you to
"bind it to a bot on that bot's profile" — which stops being true the moment
you can bind it from the chat.

## Two things that break quietly and must be fixed with it

1. **`state.repos` has no fetch trigger of its own.** It is populated only by
   visiting Connectors (`state/app.tsx:356`) or the Repos view (`:361`). With
   the view gone, a fresh launch would open the panel on an empty list and the
   drawer's picker would show "No repository yet" while repos exist. The panel
   fetches on open.
2. **The fixture transport only implements `repo.list`** (`client/fixtures.ts:1624`).
   `repo.add`, `repo.refresh`, `repo.remove` and `repo.detectLocal` fall through
   to unknown-method, so the whole flow is dead in `?fixtures=1` — which is the
   mode the film and the flow shots are recorded in.

Also fixed in passing: `CommandPalette.tsx:59-66`'s static view table is
missing `repos` **and** `skills`. With the rail row gone the palette is the
keyboard route to these, so it has to know they exist.

## The folding footer

Seven rows, 38px each, ≈290px on desktop and ≈336px on a phone where they grow
to 46px — over a third of the rail, permanently, for destinations most people
visit rarely.

**Approvals stays pinned.** `ApprovalTrail.tsx:7-40` already writes the house
rule down: fold the repetitive, never fold the thing that needs a decision. The
Approvals row carries `totalPending(state)` as a badge, and that badge is the
app's only ambient signal that a bot is blocked waiting on a human. A fold that
hides it converts the one urgent row into a row you have to remember to look
for. Everything below it folds.

**The idiom is the one already here**, five times over (`ApprovalTrail`,
`RunCard` ×2, `WorkspaceSwitcher`, `ApprovalInbox`, `Skills`): local state,
`aria-expanded` on the toggle, `is-open` on the container, `ChevronRight` /
`ChevronDown` swap, body conditionally rendered. No animated height — none of
the five animate, and introducing it here would make this the odd one out.

**Persisted**, because a preference you re-set every launch is not a
preference. `localStorage['harness.railFoot']`, read and written through the
same try/catch shape as `readTheme` / `applyTheme` (`state/app.tsx:53-76`) —
"private mode; system it is". That is the only persistence mechanism this app
has; there is no settings record and no protocol support for one.

**Default: expanded on desktop, collapsed on a phone.** Desktop loses nothing
and nobody's muscle memory breaks. A phone is where 336px of footer actually
costs you the bot list.

## The trap this sets, which is the whole reason to write it down

Three scripts navigate the rail **by accessible name**:

- `scripts/record-film.mjs:168-180` — `'Approvals'`, `'Routines'`, `'Skills'`, `'Spend'`
- `scripts/record-flows.mjs:336,340` — `'Connectors'`
- `scripts/shoot-controls.mjs:123` — `'Connectors'`

If a folded row is unmounted, every one of them misses. `record-film.mjs`'s
`nav()` swallows both the role lookup and the text fallback with
`.catch(() => {})`, so it does not fail — **it produces a film of the wrong
screens and exits 0**. That is the same shape as the three bad takes already in
`tasks/lessons.md`: a recorder with no assertions.

So: the scripts expand the footer before navigating, `nav()` stops swallowing,
and `verify` gains a check that every rail destination is reachable.
