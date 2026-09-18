# Connector setup: as direct and finished as Claude's own settings

## Where this starts

The Connectors screen is two flat lists — installed rows, then the whole
catalogue in source order, all eleven entries including the two generic MCP
escape hatches. There is no search. Status is the raw enum or whatever string
the daemon last wrote. Adding opens a drawer, which is already the right shape,
but the drawer calls the catalogue's `sampleTools` "Tools it brings" — a claim
the daemon cannot back, because `test()` never talks to the server. Where a
field needs a token there is nowhere to go and get one.

## What Claude's connector settings actually do, that we do not

- A short "connected" zone over a browsable, **searchable** directory.
- One line per entry saying what it is, before you click.
- A focused add step that shows only that connector's fields.
- A statement of what the connector grants, before and after connecting.
- State that reads as English, not as an enum.
- Confirmed removal.

The one thing we cannot copy is OAuth. Claude has a hosted redirect URI and a
registered client per provider; Lob Bot is local-first with neither. Pasting a
token is the honest local-first equivalent — so make getting the token easy
rather than faking a consent screen.

## Plan

- [x] `core/protocol.ts`: `ConnectorCatalogEntry.custom?`, field `link?`,
      `connector.test` takes `deep?` and can return `tools`.
- [x] `server/connectors/catalog.ts`: token links + scope notes where the URL
      is certain; mark the two generic MCP entries `custom: true`.
- [x] `server/connectors/manager.ts`: keep `test()` as the cheap config check;
      add `probe()`, a real MCP handshake that returns the server's own tools.
- [x] `server/rpc.ts`: route `deep` to `probe`, redact its message.
- [x] `ui/lib/connector.ts`: one plain-language reading of connector state.
- [x] `ui/views/Connectors.tsx`: connected zone, searchable directory, a named
      route for "not in the list".
- [x] `ui/components/Drawer.tsx`: example tools labelled as examples, token
      link under the field that needs it, real tools after a probe, and bind to
      a bot from the success panel.
- [x] CSS for both themes and the 760px layout.
- [x] `pnpm typecheck`, `pnpm test`.

## Review

### What changed

**The daemon can now answer the question the screen was guessing at.**
`ConnectorManager.probe()` starts the connector with the same MCP client a run
uses and reports the tools the server itself lists. `test()` is untouched and
still the cheap check `connector.add` runs, so adding a connector never waits on
an npx download; `connector.test` only probes when the caller passes `deep`,
which the UI does when a person presses Check. Failures are redacted through the
vault's `redact()` before they are stored or shown, because a stdio server
echoes its own command line and a connection string is a positional argument.

Verified against a real stdio MCP server (a two-tool server run by node):
`Connected. 2 tools.` with `['count_beans','say_hello']` written to the row; a
missing command gives `Could not start it: spawn ... ENOENT` and status `error`;
a Postgres connector whose vaulted connection string contains a password fails
without the password appearing anywhere in the message.

**The screen.** Connected rows now carry a state word, the daemon's own
sentence, and who the connector is given to -- the last of which was the gap
that made "added" feel like "working". The directory is searchable over labels,
blurbs and tool names, so "issue" finds GitHub and Linear. The two generic MCP
entries are out of that alphabetical run and under their own heading, "Not in
the list?", which is never filtered away -- a search that finds nothing is
exactly when somebody needs it.

**Honesty about tools.** `sampleTools` is labelled as examples everywhere it
appears, in the row and in the add sheet, and is replaced by the server's own
list once a check has run.

**Finishing the job where you started it.** The add sheet's success panel now
checks the connection and gives the connector to a bot, and the same control is
in the connector's own drawer. It writes the same per-bot `connectorIds` the bot
editor writes: nothing became global.

### What was deliberately not done

OAuth. Claude connects most integrations with one click because it has a hosted
redirect URI and a registered OAuth client per provider. Lob Bot has a daemon on
your machine and no server, so there is nothing to redirect to and nothing to
register. No "Connect" button implying a consent screen was added. The gap is
closed the honest way instead: where a field needs a token, the field says which
scope it needs and links to the exact page that mints one -- GitHub, Slack,
Google Cloud, Linear, Notion, Stripe, and the MCP server index for the generic
entries. Providers whose token page could not be stated with confidence got no
link rather than a guess.

### Checks

- `pnpm typecheck` -- clean across all eight packages.
- `pnpm test` -- 296 tests pass.
- `node scripts/verify.mjs` -- 55 passed, 1 skipped.
- Rendered in fixtures mode at 1380x1000 dark, 1380x1000 light and 390x844:
  list, search, no-match, add sheet, success panel, connector drawer. No console
  errors in any pass.
