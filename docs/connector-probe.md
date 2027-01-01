# Hosted MCP servers: can Lobstack sign in by itself?

Probed **2026-09-28** (23:07 UTC), and again for a second batch of services on **2026-09-29**
(19:11 UTC, [below](#2026-09-29-the-second-batch)), and a third on **2026-10-07**
([below](#2026-10-07-the-third-batch)), with `scripts/probe-mcp-servers.mjs --register`,
from a network that reaches the public internet through an HTTPS proxy. Re-run it with:

```sh
NODE_USE_ENV_PROXY=1 node scripts/probe-mcp-servers.mjs             # discovery only, registers nothing
NODE_USE_ENV_PROXY=1 node scripts/probe-mcp-servers.mjs --register  # also registers a client, as the app does
NODE_USE_ENV_PROXY=1 node scripts/probe-mcp-servers.mjs --register --only=aws,paypal  # just these
```

For each server, with no credential at all, the script:

1. POSTs an MCP `initialize`. A server that wants sign-in answers **401** with `WWW-Authenticate`.
2. Reads its protected-resource metadata (RFC 9728) and its authorization server's metadata
   (RFC 8414 / OIDC), through the MCP SDK's own discovery functions, so it sees what `auth()` in the
   app sees.
3. With `--register`: registers a public client exactly as the app does (`client_name` "Lobstack",
   redirect `http://127.0.0.1:8787/oauth/mcp/callback`, `token_endpoint_auth_method: none`, PKCE S256),
   builds the authorization URL, and follows it without a browser to see whether it reaches a login or
   consent page. A connector that asks for fewer scopes than its server lists (Coinbase) is probed
   with the scopes the app really asks for. An advertised `registration_endpoint` is not the same as one that accepts us: Dropbox
   and Figma advertise it and refuse.

It never signs anybody in and never sends a token.

Since 2026-12-30 every log-in is also asked each night, without registering: `scripts/check-logins.mjs`
says how, and `.github/workflows/nightly-logins.yml` keeps one issue about what stopped working.

## Results

| Service | URL | Unauthenticated POST | Authorization server | DCR advertised | PKCE S256 | Registers (--register) | Authorization page | Verdict |
|---|---|---|---|---|---|---|---|---|
| Linear | https://mcp.linear.app/mcp | 401 + WWW-Authenticate | https://mcp.linear.app | yes | yes | yes | 200 at mcp.linear.app/authorize "Lobstack / Authorization Request" | DCR + PKCE |
| Notion | https://mcp.notion.com/mcp | 401 + WWW-Authenticate | https://mcp.notion.com | yes | yes | yes | 302 → api.notion.com/v1/oauth/authorize | DCR + PKCE |
| Atlassian | https://mcp.atlassian.com/v1/mcp | 401 + WWW-Authenticate | https://auth.atlassian.com/VCeDsk8ZHncYF1g234fKtc4lNipbBhu3 | yes | yes | yes | 302 → id.atlassian.com/login | DCR + PKCE |
| Supabase | https://mcp.supabase.com/mcp | 401 + WWW-Authenticate | https://api.supabase.com | yes | yes | yes | 303 → supabase.com/dashboard/authorize | DCR + PKCE |
| monday.com | https://mcp.monday.com/mcp | 401 + WWW-Authenticate | https://auth.monday.com/mcp | yes | yes | yes | 302 → auth.monday.com/users/sign_up_new | DCR + PKCE |
| Miro | https://mcp.miro.com/ | 401 + WWW-Authenticate | https://mcp.miro.com/ | yes | yes | yes | 200 at mcp.miro.com/consent "Authorize Application - Miro" | DCR + PKCE |
| Sentry | https://mcp.sentry.dev/mcp | 401 + WWW-Authenticate | https://mcp.sentry.dev | yes | yes | yes | 200 at mcp.sentry.dev/oauth/authorize "Lobstack / Authorization Request" | DCR + PKCE |
| Cloudflare | https://mcp.cloudflare.com/mcp | 401 + WWW-Authenticate | https://mcp.cloudflare.com | yes | yes | yes | 200 at mcp.cloudflare.com/authorize "Authorize Lobstack / Cloudflare" [page mentions: error] | DCR + PKCE |
| Cloudflare docs | https://docs.mcp.cloudflare.com/mcp | 200 | — | no | no | — | — | HTTP 200 — no protected-resource metadata (Resource server does not implement OAuth 2.0 Protected Resource Metadata.) |
| Webflow | https://mcp.webflow.com/mcp | 401 + WWW-Authenticate | https://mcp.webflow.com | yes | yes | yes | 200 at mcp.webflow.com/oauth/authorize "Webflow MCP / Authorization Request" [page mentions: error] | DCR + PKCE |
| Dropbox | https://mcp.dropbox.com/mcp | 401 + WWW-Authenticate | https://www.dropbox.com | yes | yes | refused: Dynamic client registration is not supported. Only pre-registered MCP trusted partners are allowed. | — | registration refused |
| Stripe | https://mcp.stripe.com | 401 + WWW-Authenticate | https://access.stripe.com/mcp | yes | yes | yes | 302 → dashboard.stripe.com/login | DCR + PKCE |
| Airtable | https://mcp.airtable.com/mcp | 401 + WWW-Authenticate | https://airtable.com/oauth2/v1 | yes | yes | yes | 302 → airtable.com/login | DCR + PKCE |
| Intercom | https://mcp.intercom.com/mcp | 401 + WWW-Authenticate | https://mcp.intercom.com (fallback: server origin) | yes | yes | yes | 200 at mcp.intercom.com/authorize "Authorize access to Intercom" | DCR + PKCE — no protected-resource metadata (Resource server does not implement OAuth 2.0 Protected Resource Metadata.) |
| Zapier | https://mcp.zapier.com/api/v1/connect | 401 + WWW-Authenticate | https://mcp.zapier.com | yes | yes | yes | 200 at mcp.zapier.com/oauth/authorize "Zapier MCP" | DCR + PKCE |
| Vercel | https://mcp.vercel.com | 401 + WWW-Authenticate | https://vercel.com | yes | yes | yes | 200 at vercel.com/oauth/authorize "Authorize App" | DCR + PKCE |
| Figma | https://mcp.figma.com/mcp | 401 + WWW-Authenticate | https://api.figma.com | yes | yes | refused: HTTP 403: Invalid OAuth error response: SyntaxError: Unexpected token 'F', "Forbidden" is not valid JSON. Raw body: Forb | — | registration refused |
| Canva | https://mcp.canva.com/mcp | 401 + WWW-Authenticate | https://mcp.canva.com | yes | yes | yes | 403 at www.canva.com/api/oauth/authorize | DCR + PKCE |
| GitHub | https://api.githubcopilot.com/mcp/ | 401 + WWW-Authenticate | https://github.com/login/oauth | no | no | — | — | OAuth, no DCR — no authorization-server metadata |
| Todoist | https://ai.todoist.net/mcp | 401 + WWW-Authenticate | https://todoist.com | yes | yes | yes | 302 → todoist.com/users/showlogin | DCR + PKCE |

"Authorization page" is where the authorization URL led, followed by hand for up to five redirects.
"[page mentions: error]" is a word match on the page's text (usually its bundled script's error
strings), not an error shown to the user.

## What it decided

**Standard MCP sign-in** (`auth: 'signin'`, a button in the app, nothing to paste): Linear, Notion,
Jira and Confluence (Atlassian), monday.com, Todoist, Zapier, Miro, Webflow, Supabase, Airtable,
Sentry, Cloudflare, Stripe, Intercom. Each registered and reached the vendor's own login or consent
page. Airtable and Stripe also accept a pasted token (a personal access token, a restricted key) in
place of signing in.

**Token**: Brave Search (`@brave/brave-search-mcp-server`, `BRAVE_API_KEY`), plus the existing
GitHub, Slack, GitLab, Postgres and MongoDB. GitHub's hosted server has no dynamic registration
(authorization server `github.com/login/oauth`), so GitHub stays on the local package with the
lobstack.ai relay's one-click sign-in.

**Local**: Figma (desktop app), `http://127.0.0.1:3845/mcp`, no sign-in. It could not be probed from here: it is
served by Figma's desktop app on the user's own machine.

**Waiting on the vendor** (`status: 'requested'`, listed with a note, cannot be added):

| Kind | Why |
|---|---|
| Vercel | Registration and the authorize page work, but Vercel's docs say only approved AI clients may connect. Listed as waiting until Vercel approves Lobstack, rather than shown working and failing after consent. |
| Figma (hosted) | Registration refused (HTTP 403). Figma accepts approved clients only. |
| Canva | Registration accepted, authorize page answers **403**: Canva lets registered apps only. Planned through the lobstack.ai relay once Canva registers Lobstack. |
| Dropbox | Registration refused: "Only pre-registered MCP trusted partners are allowed." |
| Gmail, Google Calendar, Google Drive | `gmailmcp`, `calendarmcp` and `drivemcp.googleapis.com/mcp/v1` answer and list their tools, but Google's Workspace MCP servers are in developer preview and need a Google Cloud OAuth client in the preview. Planned through the relay. Zapier reaches all three today. |

Cloudflare's documentation server (`docs.mcp.cloudflare.com`) is open and needs no sign-in; the main
Cloudflare server already includes a `docs` tool, so it is not a separate connector.

## 2026-09-29: the second batch

| Service | URL | Unauthenticated POST | Authorization server | DCR advertised | PKCE S256 | CIMD advertised | Registers (--register) | Authorization page | Verdict |
|---|---|---|---|---|---|---|---|---|---|
| AWS | https://aws-mcp.us-east-1.api.aws/mcp | 200 | https://us-east-1.oauth.signin.aws/ | yes | yes | no | yes | 200 at us-east-1.signin.aws.amazon.com/v1/sessions "Amazon Web Services Sign-in" | DCR + PKCE |
| Cal.com | https://mcp.cal.com/mcp | 401 + WWW-Authenticate | https://mcp.cal.com | yes | yes | no | yes | 200 at app.cal.com/auth/oauth2/authorize "Authorize / Cal.com" [page mentions: error] | DCR + PKCE |
| Perplexity | https://api.perplexity.ai/mcp | 401 + WWW-Authenticate | https://api.perplexity.ai | yes | yes | yes | yes | 403 at console.perplexity.ai/oauth/consent | DCR + PKCE |
| HeyGen | https://mcp.heygen.com/mcp/v1/ | 401 + WWW-Authenticate | https://api2.heygen.com | yes | yes | yes | yes | 200 at app.heygen.com/oauth/authorize "HeyGen - AI Spokesperson Video Creator" | DCR + PKCE |
| Higgsfield | https://mcp.higgsfield.ai/mcp | 401 + WWW-Authenticate | https://clerk.higgsfield.ai | yes | yes | yes | yes | 200 at higgsfield.ai/auth/sign-in "Sign In • Higgsfield" | DCR + PKCE |
| PayPal | https://mcp.paypal.com/mcp | 401 + WWW-Authenticate | https://mcp.paypal.com | yes | yes | no | yes | 403 at www.paypal.com/signin | DCR + PKCE |
| Coinbase | https://agents.coinbase.com/mcp | 401 + WWW-Authenticate | https://login.coinbase.com/ | yes | yes | yes | yes | 403 at login.coinbase.com/signin | DCR + PKCE |
| Calendly | https://mcp.calendly.com | 401 + WWW-Authenticate | https://calendly.com/ | yes | yes | no | refused: (redirect_uri "must start with https in Production") | — | registration refused |
| Zoom | https://mcp.zoom.us/mcp/zoom/streamable | 401 + WWW-Authenticate | https://zoom.us | no | yes | no | — | — | OAuth, no DCR |
| X | https://api.x.com/mcp | 401 + WWW-Authenticate | https://api.x.com | no | yes | no | — | — | OAuth, no DCR |
| Shopify | https://setup.shopify.com/mcp | 200 | https://setup.shopify.com/auth | no | yes | no | — | — | OAuth, no DCR |
| Meta Ads | https://mcp.facebook.com/ads | 401 + WWW-Authenticate | https://www.facebook.com/ads | yes | yes | no | refused: Dynamic registration is not available for this client. | — | registration refused |
| Meta Instagram | https://mcp.facebook.com/instagram | 401 + WWW-Authenticate | https://www.facebook.com/instagram | yes | yes | no | refused: Dynamic registration is not available for this client. | — | registration refused |
| Meta WhatsApp Business Tools | https://mcp.facebook.com/whatsapp_business_tools | 401 + WWW-Authenticate | https://www.facebook.com/whatsapp_business_tools | yes | yes | no | refused: Dynamic registration is not available for this client. | — | registration refused |
| Azure DevOps | https://mcp.dev.azure.com/lobstack | 401 + WWW-Authenticate | https://login.microsoftonline.com/organizations/v2.0 | no | no | no | — | — | OAuth, no DCR |
| Microsoft Learn | https://learn.microsoft.com/api/mcp | 200 | — | no | no | no | — | — | HTTP 200 — no protected-resource metadata |
| GitHub | https://api.githubcopilot.com/mcp/ | 401 + WWW-Authenticate | https://github.com/login/oauth | no | no | no | — | — | OAuth, no DCR — no authorization-server metadata |

**The 403s are bot checks, not refusals.** Perplexity, PayPal and Coinbase registered us and their
authorize endpoints accepted the client; the 403 is the login page's own challenge to a request with
no JavaScript (`cf-mitigated: challenge`, "Enable JavaScript and cookies"). Opened in headless
Chromium, Coinbase showed its real sign-in page ("To continue to Unverified: Lobstack"), PayPal a
"Confirm you're human" slider, and Perplexity a Cloudflare check, each of which a person gets past.

**Coinbase was probed with the scopes the app asks for**: `mcp:accounts:read mcp:portfolios:read
mcp:products:read mcp:orders:read mcp:trades:read offline_access`, not the ten its server lists
(which include `mcp:orders:create`, `mcp:trades:create` and `mcp:transfers:create`). Registration
and the authorize page accepted the narrower request; an `invalid_scope` would have redirected
straight back.

**AWS answers without a sign-in.** Its unauthenticated `initialize` is a 200, and `tools/list` lists
every tool with no token or a made-up one; only calling a tool needs the sign-in. So a Test in the
app proves the server is there, not that the sign-in works, and says so.

**Calendly** accepts an `https://` redirect and refuses the loopback, so it needs an https page on
lobstack.ai that hands the code back to the app. **Meta** (Ads, Instagram, WhatsApp) advertises
registration and then refuses every client not on its list. **Zoom, X and Shopify** have no
registration at all: each needs an app registered with the vendor.

### What it decided (second batch)

**Standard MCP sign-in**: AWS, Cal.com, Perplexity (or a pasted API key), HeyGen, Higgsfield, PayPal,
Coinbase with read-only scopes, and Calendly through the https hand-back (below). PayPal, Stripe and Coinbase are marked as able to move money:
their tools that change anything ask a person every time, even on an agent set to "Never ask", and are
refused in a scheduled run.

**Local**: Azure, through Microsoft's `@azure/mcp` (`npx -y @azure/mcp@latest server start`), which
uses the person's own `az login`; read-only (`--read-only`) unless they allow changes.

**Built in** (a small server in the app, no vendor MCP server): watch-only wallets for MetaMask and
Coinbase Wallet (EVM addresses) and Phantom (Solana addresses), over public RPC with no keys and no
secret of any kind; Telegram and Discord through a bot token.

**Waiting** (`status: 'requested'`): Zoom (a published Zoom Marketplace app), X (bring-your-own X app), Meta Ads, Facebook Pages, Instagram and WhatsApp (Meta's
approval), eBay (an eBay developer app), Shopify (Shopify's approval), and pen.dev (its local
server's start command is not documented for every platform yet).

## 2026-09-29: Calendly through the https hand-back

Calendly registers only an `https://` redirect ("must start with https in Production"). Its catalogue
entry now says `redirect: 'https'`, and its sign-in registers
`https://www.lobstack.ai/oauth/mcp/callback` instead of the loopback. That page (the site's
`src/lib/mcp-callback.ts`) hands `code` and `state` on to `http://127.0.0.1:<port>/oauth/mcp/callback`,
this app's own callback route. The port travels inside `state` (`<port>.<nonce>`), because the page
keeps nothing; it only ever sends the browser to `127.0.0.1`, a number between 1024 and 65535, and
this fixed path. The app still checks the state (single use, ten minutes) and redeems the code with
its PKCE verifier, which never leaves the app.

Re-probed with that redirect (`NODE_USE_ENV_PROXY=1 node scripts/probe-mcp-servers.mjs --register
--only=calendly`; the probe's Calendly candidate now registers the https page, with a state shaped
the way the app shapes it):

| Service | URL | Unauthenticated POST | Authorization server | DCR advertised | PKCE S256 | CIMD advertised | Registers (--register) | Authorization page | Verdict |
|---|---|---|---|---|---|---|---|---|---|
| Calendly | https://mcp.calendly.com | 401 + WWW-Authenticate | https://calendly.com/ | yes | yes | no | yes | 200 at calendly.com/app/login "Calendly" | DCR + PKCE |

Registration succeeded and the authorize URL led to Calendly's login page, so Calendly is now
`available`. A full sign-in (logging in to a real Calendly account, the consent, the hand-back, and
the code exchange) was not done from here and still needs one run by a person, after the site's
hand-back page is deployed. Until that page is live on www.lobstack.ai, a Calendly sign-in reaches
Calendly's consent and then a 404.

## 2026-10-07: the third batch

Probed at 01:21 UTC (Mercury, Ramp, Attio and Tavily again at 01:22, see below) with
`NODE_USE_ENV_PROXY=1 node scripts/probe-mcp-servers.mjs --register --only=apollo,clay,scrap,hunter,lusha,zoominfo,apify,firecrawl,exa,tavily,attio,hubspot,robinhood,square,mercury,ramp,x402`.
Apollo, Mercury and Ramp were probed with the narrowed scopes the app asks for (catalog.ts `scopes`).

| Service | URL | Unauthenticated POST | Authorization server | DCR advertised | PKCE S256 | CIMD advertised | Registers (--register) | Authorization page | Verdict |
|---|---|---|---|---|---|---|---|---|---|
| Apollo | https://mcp.apollo.io/mcp | 401 + WWW-Authenticate | https://mcp.apollo.io | yes | yes | no | yes | 200 at app.apollo.io/ [page mentions: Error] | DCR + PKCE |
| Clay | https://api.clay.com/v3/mcp | 401 + WWW-Authenticate | https://api.clay.com | yes | yes | no | yes | 200 at app.clay.com/oauth/authorize "Go to market with unique data — and the ability to" | DCR + PKCE |
| Scrap.io | https://scrap.io/mcp | 401 + WWW-Authenticate | https://scrap.io | yes | yes | no | yes | 200 at scrap.io/app/login "Scrap.io / Login" [page mentions: error] | DCR + PKCE |
| Hunter | https://mcp.hunter.io/mcp | 401 | https://hunter.io | yes | yes | no | yes | 200 at hunter.io/users/sign_in "Sign in • Hunter" | DCR + PKCE |
| Lusha | https://mcp.lusha.com | 401 + WWW-Authenticate | https://auth.lusha.com | yes | yes | no | yes | 200 at auth.lusha.com/login "Lusha / Sign in" | DCR + PKCE |
| ZoomInfo | https://mcp.zoominfo.com/mcp | 401 + WWW-Authenticate | https://mcp.zoominfo.com | yes | yes | no | refused: Vendor with name Lobstack was not found in approved vendors | — | registration refused |
| Apify | https://mcp.apify.com | 401 + WWW-Authenticate | https://console-backend.apify.com | yes | yes | yes | yes | 200 at console.apify.com/authorize/oauth "Apify Console" [page mentions: error] | DCR + PKCE |
| Firecrawl | https://mcp.firecrawl.dev/v2/mcp-oauth | 401 + WWW-Authenticate | https://www.firecrawl.dev | yes | yes | yes | yes | 200 at www.firecrawl.dev/oauth/consent "Firecrawl / Web Data API for AI Agents" | DCR + PKCE |
| Exa | https://mcp.exa.ai/mcp?login | 401 + WWW-Authenticate | https://auth.exa.ai | yes | yes | yes | yes | 200 at auth.exa.ai/ "Exa Login" [page mentions: error] | DCR + PKCE |
| Tavily | https://mcp.tavily.com/mcp/ | 401 + WWW-Authenticate | https://mcp.tavily.com/ | yes | yes | yes | yes | 400 at auth.tavily.com/u/login/identifier (200 "Log in / Tavily Remote MCP Auth" with cookies kept, below) | DCR + PKCE |
| Attio | https://mcp.attio.com/mcp | 401 + WWW-Authenticate | https://app.attio.com | yes | yes | no | yes | 200 at app.attio.com/auth/sign-in "Attio" | DCR + PKCE |
| HubSpot | https://mcp.hubspot.com | 401 + WWW-Authenticate | https://mcp.hubspot.com | no | yes | no | — | — | OAuth, no DCR |
| Robinhood | https://agent.robinhood.com/mcp/trading | 401 + WWW-Authenticate | https://agent.robinhood.com/mcp/trading | yes | yes | no | yes | 200 at robinhood.com/oauth | DCR + PKCE |
| Square | https://mcp.squareup.com/mcp | 401 + WWW-Authenticate | https://mcp.squareup.com | yes | yes | no | yes | 200 at mcp.squareup.com/authorize "OAuth Approval / Square MCP" | DCR + PKCE |
| Mercury | https://mcp.mercury.com/mcp | 401 + WWW-Authenticate | https://mcp.mercury.com/ | yes | yes | no | yes | 200 at app.mercury.com/oauth2/login "Mercury / Banking for Startups" | DCR + PKCE |
| Ramp | https://mcp.ramp.com/mcp | 401 + WWW-Authenticate | https://mcp.ramp.com | yes | yes | no | yes | error: fetch failed (by hand: 307 → 200 at app.ramp.com/v1/authorize "Ramp", below) | DCR + PKCE |
| x402 Bazaar | https://api.cdp.coinbase.com/platform/v2/x402/discovery/mcp | 200 | — | no | no | no | — | — | HTTP 200 — no protected-resource metadata (Resource server does not implement OAuth 2.0 Protected Resource Metadata.) |

**The probe's state was too short for Mercury.** Its first run sent `state=probe`, and Mercury redirected
straight back with `invalid_state` ("must be at least 8 characters"), and Attio's first run ended in a 400
at its authorize endpoint. The app's state is 32 random bytes (mcpAuth.ts `signInState`), so the
probe now sends a 43-character one, and both reached their login pages on the re-run above.

**Ramp and Tavily, followed by hand.** The probe's own fetch failed on Ramp's second hop; with curl, the
authorize URL answers 307 to `app.ramp.com/v1/authorize` with the narrowed read scopes intact, and that
answers 200 (Ramp's sign-in). Tavily's login is Auth0's, which sets a cookie on the first hop and answers
400 to a client that drops it; with cookies kept it is a 200, "Log in | Tavily Remote MCP Auth".

**Apollo honours the narrowed request.** Its authorize endpoint passes the requested `scope` through to
its consent page unchanged (`scope=contacts_search+contact_read` for a two-scope request), so a sign-in
asks only for search, enrichment and contacts, never `emailer_messages_send_now`,
`email_account_purchase_create` or `domain_purchase_create`. What a real consent grants still needs one
sign-in by a person; a grant beyond the request is refused (`scopeProblem`).

**Hunter** answers 401 without a `WWW-Authenticate` header, but publishes protected-resource metadata at
its origin and registered a client. Its docs offer only an API key (`Authorization: Bearer` or
`X-API-KEY`), so the connector takes the key; sign-in is there if Hunter documents it.

**Robinhood** registers and reaches its authorize page, but lists one scope, `internal`: the same grant
reads a portfolio and places orders. **HubSpot** lists no `registration_endpoint` and accepts
`client_secret_post` only. **ZoomInfo** refuses registration by name.

### Servers that are not signed in to

Started here with a made-up key and asked for `tools/list` (no tool called): `@alchemy/mcp-server`
0.3.0 (97 tools), `@moralisweb3/api-mcp-server` 1.8.2 (74), `helius-mcp` 2.2.0 (10, the same with
`HELIUS_MCP_SHARED_CREDENTIAL=1`), `@coinbase/cdp-cli` 2.0.103 `mcp` (133), `@adyen/mcp` 0.6.0 (38;
`--tools=` narrows the list, checked with three). Only Adyen annotates tools read-only (27 of 38). Each
service answers a made-up key with 401 at the address its check uses (check.ts). The x402 Bazaar answers
`initialize` and `tools/list` with no credential at all: `proxy_tool_call`, `search_resources`,
`validate_endpoint`.

### What it decided (third batch)

**Standard MCP sign-in**: Apollo (narrowed scopes), Clay, Lusha, Apify (or a pasted token), Firecrawl,
Exa (`?login`), Tavily, Attio, Square, Mercury (`read offline_access`), Ramp (its `:read` scopes).
**Token**: Hunter (hosted, bearer), Alchemy, Moralis, Helius (no wallet), Coinbase Developer Platform (API
key, never the wallet secret), Adyen (read-only unless changes are allowed). **Open**: the x402 Bazaar,
without `proxy_tool_call`.

**Waiting** (`status: 'requested'`): Scrap.io (its tools are unpublished and unseen until a real
sign-in), ZoomInfo (refuses registration), HubSpot (needs a HubSpot app), Robinhood (no read-only grant).

Square, Mercury, Ramp, Adyen, Helius, Coinbase Developer Platform and Robinhood are `money`.

## 2026-10-14: the fourth batch, and every connector that still took a key

Probed **2026-10-14** (03:06 UTC) with `--register`: ClimbX (asked for), every connector that still
needed a pasted key, and every one waiting on a vendor, to see what had changed.

| Service | URL | Unauthenticated POST | Authorization server | DCR advertised | PKCE S256 | CIMD advertised | Registers (--register) | Authorization page | Verdict |
|---|---|---|---|---|---|---|---|---|---|
| ClimbX | https://climbx.so/mcp | 401 + WWW-Authenticate | https://climbx.so | yes | yes | no | yes | 200 at climbx.so/oauth/consent "Connect to ClimbX" | DCR + PKCE |
| GitLab | https://gitlab.com/api/v4/mcp | 401 + WWW-Authenticate | https://gitlab.com | yes | yes | no | yes | 403 at gitlab.com/users/sign_in (the probe's network, not the client) | DCR + PKCE |
| Alchemy | https://mcp.alchemy.com/mcp | 401 + WWW-Authenticate | https://auth.alchemy.com | yes | yes | no | yes | 302 at login.alchemy.com/authorize | DCR + PKCE |
| Hunter | https://mcp.hunter.io/mcp | 401 | https://hunter.io | yes | yes | no | yes | 200 at hunter.io/users/sign_in "Sign in • Hunter" | DCR + PKCE |
| Slack | https://mcp.slack.com/mcp | 401 + WWW-Authenticate | https://mcp.slack.com | no | yes | no | — | — | OAuth, no DCR |
| MongoDB | https://mcp.mongodb.com/mcp | 401 + WWW-Authenticate | https://authorize.mongodb.com | no | yes | yes | — | — | OAuth, no DCR (CIMD only) |
| Vercel | https://mcp.vercel.com | 401 + WWW-Authenticate | https://vercel.com | yes | yes | no | yes | 200 at vercel.com/oauth/authorize "Authorize App" | DCR + PKCE |
| Canva | https://mcp.canva.com/mcp | 401 + WWW-Authenticate | https://mcp.canva.com | yes | yes | yes | yes | 403 at www.canva.com/api/oauth/authorize | DCR + PKCE |
| Dropbox | https://mcp.dropbox.com/mcp | 401 + WWW-Authenticate | https://www.dropbox.com | yes | yes | no | refused: only pre-registered MCP trusted partners | — | registration refused |
| Figma | https://mcp.figma.com/mcp | 401 + WWW-Authenticate | https://api.figma.com | yes | yes | no | refused: HTTP 403 | — | registration refused |
| Meta Ads, Instagram, WhatsApp | https://mcp.facebook.com/… | 401 + WWW-Authenticate | https://www.facebook.com/… | yes | yes | no | refused: not available for this client | — | registration refused |
| ZoomInfo | https://mcp.zoominfo.com/mcp | 401 + WWW-Authenticate | https://mcp.zoominfo.com | yes | yes | no | refused: not an approved vendor | — | registration refused |
| Zoom | https://mcp.zoom.us/mcp/zoom/streamable | 401 + WWW-Authenticate | https://zoom.us | no | yes | no | — | — | OAuth, no DCR |
| X | https://api.x.com/mcp | 401 + WWW-Authenticate | https://api.x.com | no | yes | no | — | — | OAuth, no DCR |
| HubSpot | https://mcp.hubspot.com | 401 + WWW-Authenticate | https://mcp.hubspot.com | no | yes | no | — | — | OAuth, no DCR |
| Shopify | https://setup.shopify.com/mcp | 200 | https://setup.shopify.com/auth | no | yes | yes | — | — | OAuth, no DCR (CIMD only) |
| Google Gmail | https://gmailmcp.googleapis.com/mcp/v1 | 200 | https://accounts.google.com/ | no | yes | no | — | — | OAuth, no DCR |
| Moralis, Helius, Brave Search, Adyen | guessed `mcp.<vendor>` addresses | no answer | — | — | — | — | — | — | no hosted server |

### What it decided (fourth batch)

**New**: ClimbX, signed in to (`climbx:read climbx:write offline_access`: its tokens last an hour, and
only an offline grant renews), or an API key pasted instead.

**Sign-in where a key was the only way**: GitLab (`gitlab-hosted`, scope `mcp`; a self-managed GitLab
serves the same server at its own `/api/v4/mcp`, reached with "Any MCP server (URL)"), Alchemy
(`alchemy-hosted`, `money`: its smart-wallet tools can submit already-signed calls), and Hunter (the same
kind, now `signin`; a pasted key still wins). The replaced `gitlab` and `alchemy` kinds are `legacy`: old
rows still open and run, and only the hosted ones are offered.

**Still a key, and nothing to change**: Postgres and MongoDB (a connection string; MongoDB's hosted
server is Atlas-only and takes CIMD, not DCR), Brave Search, Moralis, Helius, Adyen and Coinbase
Developer Platform (no hosted server), Telegram and Discord (a bot token is the credential).
**Slack** signs in through the lobstack.ai relay once Lobstack's Slack app is configured there
(`SLACK_OAUTH_CLIENT_ID`/`_SECRET`); its hosted server takes directory-published apps only.

**Still waiting**, unchanged: Dropbox, Figma, Meta, ZoomInfo (refuse registration), Zoom, X, HubSpot
(need a registered app), Canva (registers, then 403 at authorize), Vercel (registers; approval still
pending from the last real sign-in), Google (developer preview), Shopify (CIMD only).

## 2026-10-21: the fifth batch, distribution and the departments with no connector

Probed **2026-10-21** (05:0x UTC) with `--register`, after a discovery pass the evening before, for
the agents in `core/templates.ts` that had nothing to publish with, measure with, or read calls from.

| Service | URL | Unauthenticated POST | Authorization server | DCR | PKCE S256 | CIMD | Registers (--register) | Authorization page | Verdict |
|---|---|---|---|---|---|---|---|---|---|
| Typefully | https://mcp.typefully.com/mcp | 401 + WWW-Authenticate | https://api.typefully.com | yes | yes | yes | yes | 200 at typefully.com/oauth/consent "Authorize access · Typefully" | DCR + PKCE |
| Buffer | https://mcp.buffer.com/mcp | 401 + WWW-Authenticate | https://auth.buffer.com | yes | yes | no | yes | 200 at auth.buffer.com/error (headless Chromium: 200 at auth.buffer.com/login "Buffer - Log In") | DCR + PKCE |
| beehiiv | https://mcp.beehiiv.com/mcp | 401 + WWW-Authenticate | https://mcp.beehiiv.com | yes | yes | no | yes | 403 at app.beehiiv.com/login (headless: Cloudflare "you have been blocked" — the probe's network) | DCR + PKCE |
| Resend | https://mcp.resend.com/mcp | 401 + WWW-Authenticate | https://api.resend.com | yes | yes | yes | yes | 200 at resend.com/login "Resend" | DCR + PKCE |
| Customer.io | https://mcp.customer.io/mcp | 401 + WWW-Authenticate | https://mcp.customer.io | yes | yes | no | yes | 200 at fly.customer.io/oauth2/mcp "Customer.io" | DCR + PKCE |
| Ahrefs | https://api.ahrefs.com/mcp/mcp | 401 + WWW-Authenticate | https://api.ahrefs.com/ | yes | yes | no | yes | 403 at app.ahrefs.com/web/oauth/authorize (headless: Cloudflare "verifying you are not a bot") | DCR + PKCE |
| Semrush | https://mcp.semrush.com/v1/mcp | 401 + WWW-Authenticate | https://oauth.semrush.com | yes | yes | no | yes | 200 at oauth.semrush.com/v2/login "oAuth2" | DCR + PKCE |
| PostHog | https://mcp.posthog.com/mcp | 401 + WWW-Authenticate | https://oauth.posthog.com | yes | yes | yes | yes | 200 at oauth.posthog.com/oauth/authorize/ "Authenticate with PostHog" | DCR + PKCE |
| Mixpanel | https://mcp.mixpanel.com/mcp | 401 + WWW-Authenticate | https://auth.mixpanel.com | yes | yes | no | yes | 200 at mixpanel.com/login/ "Login - Mixpanel" | DCR + PKCE |
| Datadog | https://mcp.datadoghq.com/api/unstable/mcp-server/mcp | 401 | https://mcp.datadoghq.com/v1/mcp | yes | yes | no | yes | 200 at app.datadoghq.com/account/login "Datadog: Log In" | DCR + PKCE |
| Fireflies | https://api.fireflies.ai/mcp | 401 + WWW-Authenticate | https://api.fireflies.ai/ | yes | yes | yes | yes | 200 at user-service-rest.fireflies.ai/auth/oidc/authorize "Login to Fireflies" | DCR + PKCE |
| Greenhouse | https://mcp.greenhouse.io/mcp | 401 + WWW-Authenticate | https://auth.greenhouse.io | yes | yes | no | yes | 200 at auth.greenhouse.io/authorize | DCR + PKCE |
| Contentful | https://mcp.contentful.com/mcp | 401 | https://mcp.contentful.com | yes | yes | no | yes | 200 at be.contentful.com/oauth/authorize "Log In - Contentful" | DCR + PKCE |
| WordPress.com | https://public-api.wordpress.com/wpcom/v2/mcp/v1 | 401 + WWW-Authenticate | https://public-api.wordpress.com | yes | yes | no | yes | 403 at wordpress.com/log-in (headless: "Confirm you are human") | DCR + PKCE |
| Taplio | https://mcp.taplio.com/mcp | **404** | https://mcp.taplio.com/ | yes | yes | no | yes | 200 at app.taplio.com/oauth/consent | sign-in works, server address unknown |
| Gong | https://mcp.gong.io/mcp | 401 + WWW-Authenticate | https://mcp.gong.io | yes | yes | no | refused: "redirect_uri is missing or invalid"; with the https hand-back: "token_endpoint_auth_method is unsupported" | — | registration refused |
| Salesloft | https://mcp.salesloft.com/mcp | 401 + WWW-Authenticate | https://accounts.salesloft.com/mcp | yes | yes | no | refused: "redirect_uris must belong to an allowed domain" (loopback and https hand-back) | — | registration refused |
| QuickBooks | https://mcp.quickbooks.intuit.com/mcp | **200** | https://oauth.platform.intuit.com/… | yes | yes | no | refused: "No matching partner configuration found" | — | registration refused |

**The 403s were followed in headless Chromium**, as Coinbase and PayPal were in the second batch:
Ahrefs and WordPress stop at a human check a person gets past; Buffer's plain-fetch "error" page is
its real login in a browser. beehiiv's Cloudflare blocked the probe's network outright, so beehiiv is
the one of these whose login nobody here has seen; it registered, and a person's sign-in is the test.

Mailchimp, Metricool, Ghost, YouTube, Help Scout and Gusto did not answer at the addresses tried
(guessed, `mcp.<vendor>.com/mcp`); that says nothing about whether they have a server. Pipedrive and
Rippling answered 401 with no sign-in metadata (token only). Xero, Docusign and Zendesk have no
dynamic registration. None of these were added.

### What it decided (fifth batch)

**Standard MCP sign-in**: Typefully, Buffer, beehiiv, Resend, Customer.io, Ahrefs, Semrush, PostHog,
Mixpanel, Datadog, Fireflies, Greenhouse, Contentful, WordPress.com.

**Publishing** (`risk: 'publishes'`, new): Typefully, Buffer, beehiiv, Contentful, WordPress.com, and
the existing ClimbX, Webflow and Higgsfield (its TikTok publishing), plus the waiting X, Facebook Pages
and Instagram. Every call on one that changes anything asks a person, even on "Never ask", with no
"always allow" and no earned permission, and a scheduled run is refused one — the money rule
(`applyApprovalPolicy`). Drafting through the same connector asks too: the daemon cannot tell a
draft from a post by a tool's name.

**Waiting** (`status: 'requested'`, each with a `blocker`): Gong (`lobstack-app`: needs a client
secret, so the relay), Salesloft and QuickBooks (`vendor`). Taplio is left out until its server
address is known.

**Every pending connector now says who it waits on** (`blocker`): `vendor` for Canva, Figma, Vercel,
Dropbox, Meta (Ads, Instagram, WhatsApp), ZoomInfo, pen.dev, Salesloft and QuickBooks;
`lobstack-app` for Gmail, Calendar, Drive, Zoom, X, Facebook Pages, eBay, HubSpot, Shopify and Gong;
`unseen` for Scrap.io; `scope` for Robinhood.

## 2026-10-22: the team batch, CRM, support and project management

Probed 2026-10-23 00:54 UTC with `--register --only=clickup,asana,salesforce`.

| Service | URL | Unauthenticated POST | Authorization server | DCR advertised | PKCE S256 | CIMD advertised | Registers (--register) | Authorization page | Verdict |
|---|---|---|---|---|---|---|---|---|---|
| ClickUp | https://mcp.clickup.com/mcp | 401 + WWW-Authenticate | https://mcp.clickup.com | yes | yes | no | yes | 200 at app.clickup.com/api "ClickUp" | DCR + PKCE |
| Asana | https://mcp.asana.com/v2/mcp | 401 + WWW-Authenticate | https://app.asana.com | no | yes | no | — | — | OAuth, no DCR |
| Salesforce (hosted) | https://api.salesforce.com/platform/mcp/v1/platform/sobject-all | 401 ("JWT Token is required", no WWW-Authenticate) | https://login.salesforce.com | yes | yes | no | refused: invalid client credentials | — | registration refused |

**ClickUp** (developer.clickup.com/docs/connect-an-ai-assistant-to-clickups-mcp-server): OAuth only,
open to any client with OAuth 2.1 and PKCE. Standard sign-in. Tool calls count against a per-plan
daily MCP limit (100 a day on Free Forever, 300 on Unlimited); `initialize` and `tools/list` do not.

**Asana** (developers.asana.com/docs/integrating-with-asanas-mcp-server): V2 needs an "MCP app"
from Asana's developer console with a client id and secret; dynamic registration is not supported.
V1 (`/sse`) shut down on 2026-08-05. Listed as waiting on Lobstack's Asana app (`lobstack-app`),
which signs in through the relay, as HubSpot and Gong will.

**Salesforce**: the hosted servers (developer.salesforce.com/docs/platform/hosted-mcp-servers) sign
in only with an External Client App each customer creates in their own org and whose consumer key
the client is given; registration is refused. The app has no "use your own OAuth client" path, so
Salesforce is offered through Salesforce's own DX MCP server instead (`@salesforce/mcp` 0.30.15,
github.com/salesforcecli/mcp), on this computer, with the person's Salesforce CLI login
(`sf org login web`), the way Azure uses `az login`. It runs with `--toolsets data` (`run_soql_query`
plus the core `get_username`), `--orgs` set to one org, and `--no-telemetry`. Watched starting with
an empty HOME and answering `tools/list` with `get_username`, `resume_tool_operation` and
`run_soql_query`; `sweep-connectors.mjs --only=salesforce`: starts, 2 tools (the allowlist) on Linux.

**Then dropped (2026-10-23):** on the Windows check, the first `npx -y @salesforce/mcp@latest` (about
600 MB installed) did not finish starting within the 600 s limit, so a Windows customer's first
connect would fail. Salesforce is listed as waiting on Lobstack (`lobstack-app`): the hosted server
with a "use your own Salesforce app" option is the way in.

**Zendesk** has no server of its own to probe. Its MCP products are a client (action flows that call
other servers) and a ChatGPT channel; a server for assistants is announced, not published. The
Zendesk Marketplace "MCP Server" is Swifteq's, a third party that holds the Zendesk grant, so it is
not offered as Zendesk's. Listed as waiting on Zendesk (`vendor`), with no address.

### What it decided (team batch)

**Standard MCP sign-in**: ClickUp.
**Waiting**: Salesforce and Asana (`lobstack-app`), Zendesk (`vendor`).

## 2026-10-22: 1Password, and why it is this server

Asked for "1Password as a connector". 1Password's position decides the shape: it "will not use MCP
to expose raw credentials or secrets", and secrets "should not be exchanged over a non-deterministic
channel driven by an AI agent or LLM" (1password.com/blog/where-mcp-fits-and-where-it-doesnt). Its
SDK guide for agents calls passing secrets to the model "not our recommended integration approach".

1Password ships two official MCP servers:

| Server | How it runs | Auth | What an agent sees | Decision |
|---|---|---|---|---|
| **Environments** | `1password-mcp`, stdio, started by the 1Password desktop app | A prompt in the desktop app, per client; lasts until 1Password locks. Turned on at Settings › Developer › Integrate with MCP clients | Environment and variable **names** only: "the server cannot return secret values stored in 1Password to the client, even if an agent requests them" | **Added** as `1password`, `auth: 'local'`, read-only unless "Allow changes" |
| SaaS Manager (formerly Trelica) | Remote `https://mcp.1password.com/trelica/mcp`, or local `sm-mcp` | Remote: a bearer token minted from client credentials, valid about an hour, no DCR. Local: `sm-mcp login` | The organisation's SaaS apps, owners and licences (admin data) | Not added: an hourly token is not something a person can paste once, and the local server's run command is not documented |

**2026-10-30: service account, no desktop app.** The Environments row above needs the 1Password desktop app installed, unlocked and set up for MCP. It is now `legacy`, replaced by `1password-vault`: a 1Password service account token (vault-scoped, made at 1password.com) used by a built-in server (`builtin/onepassword.ts`) through 1Password's official JavaScript SDK (`@1password/sdk`, MIT). Tools return titles, categories, tags, websites, field labels and `op://` references, never a field's value or notes; `onepassword_create_login` (only with "Allow changes") generates the password inside the server and returns only its reference. The SDK's 14 MB WebAssembly core is read from its own directory, so the packager ships `@1password/sdk` and `@1password/sdk-core` beside `builtin-server.mjs` rather than bundling them. Service accounts cannot see Personal, Private or Employee vaults, and are rate-limited by 1Password.

Community servers that read a vault's passwords and hand them to the model were not considered: they
are what 1Password's rule is about.

Not probed: the Environments server exists only inside the desktop app, which is not on this
machine. Its tools are from 1Password's developer docs (`append_variables`, `authenticate`,
`create_environment`, `rename_environment`, `create_local_env_file`, and the read-only
`list_environments`, `list_variables`, `list_local_env_files`). The docs do not say whether the
server runs on Windows; Codex, the Kiro plugin and mounted .env files are documented as Mac and
Linux only. A first Test in the app on each OS is the proof.

## 2026-12-30: the store batch, thirty apps people ask for

Discovery ran at 07:04 UTC. Registration ran at 17:15 UTC, with Brandon's yes, and then the app's own
log-in code (`McpSignIn`) opened each company's page in a real browser. Nobody has finished a log-in with a
real account on any of them.

- **26 of 27 registered us. 25 show their own log-in page.**
- **Hootsuite refuses:** 403 from its content network to every try, from this machine and from a home
  connection. It is `requested`.
- **Read AI registers us, then sends the person to `http://api.read.ai/oauth/login`.** Nothing answers on that
  address: it timed out from both networks. Over https the same address goes on to its log-in. It is `requested` until they fix it.
- **Context7** shows its security check to an automated browser. It was left alone, so no
  one has seen the page behind it.
- **Railway** shows "Authorization Error" to anything that keeps no cookies, the probe included. In a browser
  it reaches its log-in page.
- Coda, Hugging Face and Kiwi.com are not registered with: two take a token and one is open.

```sh
NODE_USE_ENV_PROXY=1 node scripts/probe-mcp-servers.mjs --register --only="<names>"
```

Every other app was checked again without registering at 17:20 UTC. 78 offer
registration, and each one that doesn't is already `requested`, takes a token or needs no log-in. Moralis, Helius,
Brave Search and Adyen could not be reached from here; the app runs those as local programs with a key.

| Service | URL | Unauthenticated POST | Authorization server | DCR advertised | PKCE S256 | CIMD advertised | Registers (--register) | Authorization page | Verdict |
|---|---|---|---|---|---|---|---|---|---|
| Trello | https://mcp.trello.com/v1 | 401 + WWW-Authenticate | https://auth.atlassian.com/VCeDsk8ZHncYF1g234fKtc4lNipbBhu3 | yes | yes | yes | yes | log-in page | DCR + PKCE |
| Basecamp | https://mcp.basecamp.com/mcp | 401 + WWW-Authenticate | https://app.basecamp.com | yes | yes | yes | yes | log-in page | DCR + PKCE |
| TickTick | https://mcp.ticktick.com | 401 + WWW-Authenticate | https://ticktick.com/ | yes | yes | no | yes | log-in page | DCR + PKCE |
| Evernote | https://mcp.evernote.com/mcp | 401 + WWW-Authenticate | https://accounts.evernote.com | yes | yes | no | yes | log-in page | DCR + PKCE |
| Granola | https://mcp.granola.ai/mcp | 401 + WWW-Authenticate | https://mcp-auth.granola.ai | yes | yes | yes | yes | log-in page | DCR + PKCE |
| Fathom | https://api.fathom.ai/mcp | 401 + WWW-Authenticate | https://api.fathom.ai | yes | yes | no | yes | log-in page | DCR + PKCE |
| Read AI | https://api.read.ai/mcp | 401 + WWW-Authenticate | https://authn.read.ai/ | yes | yes | no | yes | **times out** | its page is down |
| Lucid | https://mcp.lucid.app/mcp | 401 | https://mcp.lucid.app | yes | yes | yes | yes | log-in page | DCR + PKCE |
| Superhuman Mail | https://mcp.mail.superhuman.com/mcp | 401 + WWW-Authenticate | https://mcp.auth.mail.superhuman.com | yes | yes | yes | yes | log-in page | DCR + PKCE |
| Jotform | https://mcp.jotform.com | 401 | https://oauth2.jotform.com | yes | yes | no | yes | log-in page | DCR + PKCE |
| Mailchimp | https://mcp.mailchimp.com/mcp | 401 + WWW-Authenticate | https://oauth.mailchimp.com | yes | yes | yes | yes | log-in page | DCR + PKCE |
| Klaviyo | https://mcp.klaviyo.com/mcp | 401 + WWW-Authenticate | https://mcp.klaviyo.com | yes | yes | yes | yes | log-in page | DCR + PKCE |
| Hootsuite | https://mcp.hootsuite.com/perch | 401 + WWW-Authenticate | https://platform.hootsuite.com | yes | yes | no | **no, 403** | — | refused |
| Close | https://mcp.close.com/mcp | 401 + WWW-Authenticate | https://api.close.com | yes | yes | no | yes | log-in page | DCR + PKCE |
| Help Scout | https://mcp.helpscout.net/mcp | 401 + WWW-Authenticate | https://mcp.helpscout.net | yes | yes | no | yes | log-in page | DCR + PKCE |
| PandaDoc | https://mcp.pandadoc.com/v1/mcp | 401 + WWW-Authenticate | https://app.pandadoc.com/ | yes | yes | yes | yes | log-in page | DCR + PKCE |
| Wix | https://mcp.wix.com/mcp | 401 + WWW-Authenticate | https://mcp.wix.com | yes | yes | no | yes | log-in page | DCR + PKCE |
| Framer | https://mcp.framer.com/mcp | 401 + WWW-Authenticate | https://api.framer.com/auth/oauth | yes | yes | no | yes | log-in page | DCR + PKCE |
| fal | https://mcp.fal.ai/mcp-relay | 401 + WWW-Authenticate | https://authkit.fal.ai | yes | yes | yes | yes | log-in page | DCR + PKCE |
| Runway | https://mcp.runwayml.com/mcp | 401 + WWW-Authenticate | https://mcp.runwayml.com | yes | yes | no | yes | log-in page | DCR + PKCE |
| Descript | https://api.descript.com/v2/mcp | 401 + WWW-Authenticate | https://auth.descript.com | yes | yes | yes | yes | log-in page | DCR + PKCE |
| Postman | https://mcp.postman.com/minimal | 401 + WWW-Authenticate | https://mcp.postman.com | yes | yes | yes | yes | log-in page | DCR + PKCE |
| Context7 | https://mcp.context7.com/mcp/oauth | 401 + WWW-Authenticate | https://clerk.context7.com | yes | yes | yes | yes | security check | DCR + PKCE |
| Neon | https://mcp.neon.tech/mcp | 401 + WWW-Authenticate | https://mcp.neon.tech | yes | yes | yes | yes | log-in page | DCR + PKCE |
| Netlify | https://mcp.netlify.com/mcp | 401 + WWW-Authenticate | https://mcp.netlify.com/ | yes | yes | no | yes | log-in page | DCR + PKCE |
| Railway | https://mcp.railway.com | 401 + WWW-Authenticate | https://backboard.railway.com | yes | yes | yes | yes | log-in page | DCR + PKCE |
| Grafana Cloud | https://mcp.grafana.com/mcp | 401 + WWW-Authenticate | https://mcp.grafana.com/mcp | yes | yes | yes | yes | log-in page | DCR + PKCE |
| Coda | https://coda.io/apis/mcp | 401 + WWW-Authenticate | https://coda.io | yes | yes | no | — | — | DCR + PKCE |
| Hugging Face | https://huggingface.co/mcp?login | 429 | https://huggingface.co | yes | yes | yes | — | — | DCR + PKCE |
| Kiwi.com | https://mcp.kiwi.com | 200 | — | no | no | no | — | — | HTTP 200 — no protected-resource metadata (Resource server does not implement OAuth 2.0 Protected Resource Metadata.) |

Hugging Face answered **429** (too many requests) in this run. Minutes earlier `?login` answered 401
with no token and with a made-up one, while plain `/mcp` answered 200 with no token. So the `?login`
address is the one used, and the check asks `https://huggingface.co/api/whoami-v2`, which also
answered a made-up token with 401. Coda answered a made-up token with 401.

### What it decided (store batch)

**Standard MCP log-in, if registration accepts us**: the first twenty-seven rows. TickTick and Postman
also take a pasted token. Close is asked for `mcp.read mcp.write_safe offline_access` only: its docs
put sending, updating deals and deleting under `mcp.write_destructive`.

**Token**: Coda and Hugging Face. Both advertise registration, but neither lists `none` as a token
auth method, which is how the app registers.

**Open**: Kiwi.com, with `search-flight` only. Its other tool, `feedback-to-devs`, writes to Kiwi.com.

**Publishing** (`risk: 'publishes'`): Wix and Framer. Hootsuite is `writes`: its Perch server saves
drafts and does not publish.

**No tool was called.** Tool names in the catalogue are from each vendor's docs, or left empty where
the docs do not name them.

## 2026-12-30: the second store batch, twenty-nine more

Probed 2026-12-31T05:37:25.661Z, **without registering**. Monid and Treg were asked for by name; the rest are popular
names from a public list of connectors, each through its own company's server.

**NOTHING HAS BEEN REGISTERED YET.** A server that advertises registration can still refuse us, as Hootsuite did
in the batch before. Run this before a release, with Brandon's yes, and move any that refuses to `requested`:

```sh
NODE_USE_ENV_PROXY=1 node scripts/probe-mcp-servers.mjs --register --only="<names>"
```

What was done instead:

- `scripts/check-logins.mjs` found all 27 log-ins there: each desk that registers apps was open to a form that
  can't be read, and each log-in page answered.
- Each company's own docs were read for a list of allowed apps. **Typeform has one** ("we may exceptionally add it to
  our Dynamic Client Registration (DCR) allowlist"), though it passed every check above. It is not offered.
- Bright Data, Lovable and Productboard say in their docs that an app on the person's own computer may register
  itself with a `127.0.0.1` address.

| Service | URL | Unauthenticated POST | Authorization server | DCR advertised | PKCE S256 | CIMD advertised | Registers (--register) | Authorization page | Verdict |
|---|---|---|---|---|---|---|---|---|---|
| Monid | https://mcp.monid.ai/v1 | 401 + WWW-Authenticate | https://clerk.app.monid.ai | yes | yes | no | — | — | DCR + PKCE |
| Treg | https://treg.to/mcp/ | 401 + WWW-Authenticate | https://treg.to | yes | yes | yes | — | — | DCR + PKCE |
| Typeform | https://api.typeform.com/mcp | 401 + WWW-Authenticate | https://api.typeform.com | yes | yes | yes | — | — | DCR + PKCE |
| Tally | https://api.tally.so/mcp | 401 + WWW-Authenticate | https://api.tally.so/mcp | yes | yes | no | — | — | DCR + PKCE |
| Amplitude | https://mcp.amplitude.com/mcp | 401 + WWW-Authenticate | https://mcp.amplitude.com | yes | yes | yes | — | — | DCR + PKCE |
| Shortcut | https://mcp.shortcut.com/mcp | 401 + WWW-Authenticate | https://api.app.shortcut.com | yes | yes | yes | — | — | DCR + PKCE |
| Whimsical | https://mcp.whimsical.com/mcp | 401 + WWW-Authenticate | https://mcp.whimsical.com | yes | yes | yes | — | — | DCR + PKCE |
| Brevo | https://mcp.brevo.com/v1/brevo/mcp | 401 + WWW-Authenticate | https://mcp.brevo.com/oauth | yes | yes | no | — | — | DCR + PKCE |
| MailerLite | https://mcp.mailerlite.com/mcp | 401 + WWW-Authenticate | https://mcp.mailerlite.com | yes | yes | no | — | — | DCR + PKCE |
| Bitly | https://api-ssl.bitly.com/v4/mcp | 401 + WWW-Authenticate | https://api-ssl.bitly.com | yes | yes | no | — | — | DCR + PKCE |
| Metricool | https://ai.metricool.com/mcp | 401 + WWW-Authenticate | https://ai.metricool.com | yes | yes | no | — | — | DCR + PKCE |
| Readwise | https://mcp2.readwise.io/mcp | 401 + WWW-Authenticate | https://readwise.io/o/ | yes | yes | no | — | — | DCR + PKCE |
| Raindrop.io | https://api.raindrop.io/rest/v2/ai/mcp | 401 + WWW-Authenticate | https://api.raindrop.io | yes | yes | no | — | — | DCR + PKCE |
| OpenRouter | https://mcp.openrouter.ai/mcp | 401 + WWW-Authenticate | https://mcp.openrouter.ai | yes | yes | no | — | — | DCR + PKCE |
| Bright Data | https://mcp.brightdata.com/mcp | 401 + WWW-Authenticate | https://brightdata.com | yes | yes | no | — | — | DCR + PKCE |
| Better Stack | https://mcp.betterstack.com | 401 + WWW-Authenticate | https://betterstack.com | yes | yes | yes | — | — | DCR + PKCE |
| Honeycomb | https://mcp.honeycomb.io/mcp | 401 + WWW-Authenticate | https://ui.honeycomb.io | yes | yes | yes | — | — | DCR + PKCE |
| Sanity | https://mcp.sanity.io | 401 + WWW-Authenticate | https://mcp.sanity.io | yes | yes | no | — | — | DCR + PKCE |
| IFTTT | https://ifttt.com/mcp | 401 + WWW-Authenticate | https://ifttt.com | yes | yes | no | — | — | DCR + PKCE |
| Consensus | https://mcp.consensus.app/mcp | 401 + WWW-Authenticate | https://consensus.app | yes | yes | no | — | — | DCR + PKCE |
| CoinGecko | https://mcp.api.coingecko.com/mcp | 200 | — | no | no | no | — | — | HTTP 200 — no protected-resource metadata (Resource server does not implement OAuth 2.0 Protected Resource Metadata.) |
| Productboard | https://mcp.productboard.com | 401 + WWW-Authenticate | https://mcp.productboard.com | yes | yes | no | — | — | DCR + PKCE |
| lemlist | https://app.lemlist.com/mcp | 401 + WWW-Authenticate | https://app.lemlist.com | yes | yes | no | — | — | DCR + PKCE |
| Lovable | https://mcp.lovable.dev | 401 + WWW-Authenticate | https://lovable.dev/oauth | yes | yes | yes | — | — | DCR + PKCE |
| Circleback | https://circleback.ai/api/mcp | 401 + WWW-Authenticate | https://circleback.ai | yes | yes | yes | — | — | DCR + PKCE |
| Upstash | https://mcp.upstash.com/mcp | 401 + WWW-Authenticate | https://clerk.upstash.com | yes | yes | no | — | — | DCR + PKCE |
| MotherDuck | https://api.motherduck.com/mcp | 401 + WWW-Authenticate | https://mcp-auth.motherduck.com | yes | yes | no | — | — | DCR + PKCE |
| Cloudinary | https://asset-management.mcp.cloudinary.com/mcp | 401 + WWW-Authenticate | https://asset-management.mcp.cloudinary.com | yes | yes | no | — | — | DCR + PKCE |
| trivago | https://mcp.trivago.com/mcp | 200 | https://auth.trivago.com/server | no | no | no | — | — | OAuth, no DCR — no authorization-server metadata |
| AgentMail | https://mcp.agentmail.to/mcp | 401 + WWW-Authenticate | https://clerk.console.agentmail.to | yes | yes | no | — | — | DCR + PKCE |

### What it decided (second store batch)

**Standard MCP log-in**: 27. Brevo, Bitly and Raindrop.io also take a pasted token, as their docs offer.

**Open**: CoinGecko and trivago. Both list only tools marked read-only.

**Publishing** (`risk: 'publishes'`): Metricool, Sanity and Lovable.

**Not offered**, though people ask for them:

| App | Why |
|---|---|
| Typeform | Registers only apps on its list. |
| SurveyMonkey | Its help page says only Claude, ChatGPT and Gemini may connect. |
| Gamma | Its docs say the address a log-in comes back to must be registered with Gamma first. |
| Guru | Lets in a few apps it knows; others may have to ask its support. |
| Similarweb | Its docs ask for a key and for a word with its support. |
| Box, Front, Wrike, Smartsheet, DocuSign, Google BigQuery | No open registration: each needs an app registered with the company. |
| Xero, PagerDuty, Render, Dovetail, Devin, ElevenLabs, Chargebee | No open registration. Some take a published description of the app instead, which Lobstack doesn't have yet. |
| Make, Gusto, Razorpay, BioRender, Plane, Mem0, Day.ai, Wistia | Registration is open, but only to an app that can hold a secret. |
| Replicate | Its docs give an older kind of address (`/sse`). |
| Strava | Doesn't list the kind of proof Lobstack uses (PKCE S256). |

## 2026-12-31: every "Soon" app

Brandon: no "Soon", nobody makes an app or copies a client ID, and nothing goes through Zapier. A person
logs in at the company, and that's all. Read from each server's own metadata (nothing registered):

| Way in | Apps | What it needs |
|---|---|---|
| Our description at an address (a client ID metadata document) | Vercel, Zendesk | `https://www.lobstack.ai/oauth/client-metadata.json`, live since 2026-12-31. Vercel's page then says "Lobstack". Zendesk asks a person to log in before it reads the page, so it is not proven. Zendesk's is at `https://<company>.zendesk.com/mcp`, and its admin turns it on (early access). |
| Lobstack's own app, through the relay | Gmail, Google Calendar, Google Drive, HubSpot, Asana, Zoom, Meta Ads, X, Dropbox | One app per company in Lobstack's name, its two values in the website's environment. Not in the Store until then; it shows as a plain log-in as soon as they are in (`connector.catalog`), with no update. |
| Lobstack's own app, and our own server calling the company's API | QuickBooks, Salesforce, Facebook Pages, Instagram, eBay | Their servers let nobody new in, or don't exist. Salesforce's stopped taking new outside apps: each customer registers every agent in its Headless Toolkit App and copies the keys, and older apps stop on December 8, 2027. Ours runs on the person's computer (`server/src/builtin/rest.ts`, `quickbooks.ts`, `salesforce.ts`, `meta.ts`, `ebay.ts`), so what it reads never passes through lobstack.ai, which only makes and renews the log-in. QuickBooks reads only. Not proven with a real account yet. |
| Already open | Scrap.io, Robinhood | Robinhood has one permission that includes trading, so it is a money connector: every trade asks. |
| Taken out, 2026-12-31 (Brandon) | Gong, Salesloft, Hootsuite | Gong charges $1,500 a year to review an app. Nobody had ever been able to connect any of the three. |
| Not shown | Shopify, Figma (hosted), WhatsApp Business, pen.dev, Read AI, ZoomInfo | They pick who gets in, or their log-in doesn't open. |

X charges the app's owner for every post read or written. Google's three servers left preview
(developers.google.com/workspace/guides/configure-mcp-servers). They list their tools to anybody, so a check asks
Google's own API instead. Shopify's lists its tools to anybody too. `https://gmailmcp.googleapis.com/mcp/v1self` is
the address for a client that can't show Google's own confirmation: it has 25 tools and none that sends, replies or
forwards (read 2026-12-31), so Gmail drafts and the person sends.

**Saying it is not doing it.** Dropbox and Shopify list `client_id_metadata_document_supported: true` as well, and both
refused the live page: Dropbox with `unknown_client_id`, Shopify with `unauthorized_client`, the same as they answer an
address with nothing at it. They take only companies on their own list. Dropbox also takes an ordinary app from its App
Console, so it goes through the relay. Try the real log-in address before calling one of these ready.
