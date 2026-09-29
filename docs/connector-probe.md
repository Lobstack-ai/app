# Hosted MCP servers: can Lobstack sign in by itself?

Probed **2026-09-28** (23:07 UTC), and again for a second batch of services on **2026-09-29**
(19:11 UTC, [below](#2026-09-29-the-second-batch)), with `scripts/probe-mcp-servers.mjs --register`,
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
their tools that change anything ask a person every time, even on a bot set to "Never ask", and are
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
