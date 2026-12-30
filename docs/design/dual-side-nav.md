# Dual side navigation

Status: built on `claude/dual-side-nav` (2026-12-09). Desktop window only; the phone app's bottom tabs are untouched.

## Why

The sidebar was one of two things: a 248px column of names (Home, Approvals, Library, every agent, every team, then four rooms and Settings at the foot) or a 64px column of icons that showed the same rows as faces and two-letter tiles. With ten agents and a few teams the column was mostly lists, the rooms were pushed to the bottom edge, and the icon mode was a different layout to learn. Hermes Agent's calm single left column is the reference for tone: few rows, even spacing, quiet ink.

The new layout splits *where you can go* from *what is in there*, both on the left:

```
| rail (64) | panel (240, 200-360) | main area                       |
|  [N]      |  AGENTS          + ⇤ |                                  |
|  Home     |  [search agents    ] |                                  |
|  Approv 3 |  (o) Repo Watcher  2 |                                  |
|  Agents   |  (o) Inbox Triage  … |                                  |
|  Teams    |  ...                 |                                  |
|  Library  |  + New agent         |                                  |
|  Autom.   |                      |                                  |
|  Activity |                      |                                  |
|  Apps     |                      |                                  |
|           |                      |                                  |
|  Updates• |                      |                                  |
|  Settings |                      |                                  |
|  [BC]     |                      |                                  |
```

## Column 1: the rail (64px)

Top to bottom, one 4px rhythm (40px targets, 4px apart; #337):

| Item | Does | Badge |
| --- | --- | --- |
| Workspace tile (initial) | Opens the workspace switcher beside the rail | ring dot when something waits in another workspace |
| Home (⌘1) | Home page; panel shows Needs you, Working, Recent | |
| Approvals (⌘2) | Approvals page; panel lists agents waiting on you | count, ink |
| Agents | Panel only: the agent list (main area stays) | dot when an agent has unread replies |
| Teams | Panel only: the team list | |
| Library (⌘3) | Library page; panel lists collections and agents | |
| Automations | Schedules/Events page; panel lists them and each schedule | |
| Activity | Last Activity page; panel lists Runs, Background tasks, Spend, Performance, Tables | |
| Apps & Skills | Apps & Skills page; panel lists categories | |
| — bottom — | | |
| Updates | Only while an update is waiting; opens Settings › Updates | dot |
| Settings (⌘,) | Settings dialog | |
| Account | Only when signed in to Lobstack; initials; opens Settings › Devices | |

Each item has an accessible name, a tooltip with its shortcut, and a 10px label under the icon (right-click the rail to hide labels; remembered). Active = ink wash (`--accent-quiet`), never a hue. Counts are ink (`.badge--needs`); gold stays on approve buttons, red on errors, amber on warnings. The connection line (Reconnecting…, Can't reach) becomes a coloured dot under the workspace tile and a full line at the top of the panel.

While Settings is open, Settings is the one lit item (A-22).

## Column 2: the panel (240px)

Header: destination name (with a quiet count for Agents and Teams), a `+` where something can be made (Agents, Teams, Automations), and a collapse button (⇤). While the panel shows, the top bar's own sidebar button is hidden (one switch, one button); it comes back when the panel is collapsed. Body scrolls with the thin auto-hide scrollbar from #337. Section headers are mono caps with a quiet count.

| Destination | Panel contents | Selecting an item |
| --- | --- | --- |
| Home | NEEDS YOU (agents with approvals or stuck), WORKING (agents mid-run), RECENT (threads from the last day, from `home.overview`) | opens that agent / thread |
| Approvals | WAITING ON YOU per agent, with counts; "All approvals" | Approvals page focused on that agent's first card |
| Agents | search (once there are more than five), every agent (Lob head, status, unread, count), "+ New agent" | opens its conversation; right-click: Open, Agent details, Mark unread, Delete |
| Teams | every team, "Start a team" | team home; right-click: Open, Delete |
| Library | COLLECTIONS (Documents, Apps, Other files, Everything), BY AGENT | Library page with that filter |
| Automations | PAGES (Schedules, Events), SCHEDULES (each routine), "+ New schedule" | page, or the routine's drawer |
| Activity | Runs, Background tasks, Spend, Performance, Tables | that page |
| Apps & Skills | All, Connected, Skills, Recommended, then each catalogue group | Apps & Skills page on that chip |

When the panel shows Automations or Activity, the tab bar over those pages is hidden: the panel already is that list. Collapsed, the tabs come back.

Which panel shows: clicking a rail item picks it. After that it follows the page you go to, except that opening a conversation from Home or Approvals keeps that panel (so the list you came from stays put).

## States and sizes

- **Expanded** (default over 1000px): rail + panel, panel pushes the main area.
- **Collapsed**: rail only. This replaces the old icon-rail mode.
- **Peek**: collapsed, hover a rail item for 300ms and its panel slides over the main area with a shadow; leaving rail and panel closes it after 250ms. Clicking Agents/Teams (or → on any rail item) opens a peek that stays until Escape, a pick, or a click outside.
- **Narrow** (761–999px): always opens collapsed; ⌘B expands for this session only.
- **Phone width** (760px and under, browser tab): the old slide-over, now rail + panel together. The phone app (`phone.html`) keeps its bottom tabs.
- Panel width: 240px default, drag its right edge between 200 and 360px; the edge is also a focusable separator (←/→ by 16px, double-click resets). Rail 64px.
- Motion: width and peek slide over `--dur` (180ms), none under reduced motion.

## Keyboard

- ⌘B / Ctrl+B and the top bar's sidebar button: collapse / expand the panel (unchanged key).
- ⌘1 Home, ⌘2 Approvals, ⌘3 Library, ⌘, Settings, ⌘N, ⌘⇧N, ⌘[ ⌘] unchanged.
- F6 cycles sidebar → page → message box; the sidebar is now the rail and the panel.
- In the rail: ↑/↓ move, Enter opens, → moves into the panel (peeking it when collapsed). In the panel: ↑/↓ move, ← back to the rail, Shift+F10 / Menu key opens a row's menu. One Tab stop in each column.
- Alt+↑/↓ (agent above/below) and Alt+Shift+↓ (next waiting) unchanged.

## Persistence and migration

Stored in `localStorage` under `harness.nav` — and `harness.nav.<userId>` once the Lobstack account is known, so two people on one computer keep their own layout: `{ collapsed, width, labels }`.

On first run, if `harness.nav` is missing, the old `harness.rail` setting is read once: `wide: "collapsed"` (the icon rail) becomes `collapsed: true` (rail only); anything else becomes expanded. The old key is then removed. The old "mid" choice is dropped because narrow windows now always open collapsed.

## Not changed

Routes and view kinds, the command palette, the menus' commands (View › "Hide Sidebar Panel" is the same `view.rail` command), unread and approval counts, delete confirmations, the phone app. There was no drag-to-reorder for agents before, so none to keep.
