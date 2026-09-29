# Hosted MCP servers: can Lobstack sign in by itself?

Probed **2026-09-28** (23:07 UTC) with `scripts/probe-mcp-servers.mjs --register`, from a network
that reaches the public internet through an HTTPS proxy. Re-run it with:

```sh
NODE_USE_ENV_PROXY=1 node scripts/probe-mcp-servers.mjs             # discovery only, registers nothing
NODE_USE_ENV_PROXY=1 node scripts/probe-mcp-servers.mjs --register  # also registers a client, as the app does
```

For each server, with no credential at all, the script:

1. POSTs an MCP `initialize`. A server that wants sign-in answers **401** with `WWW-Authenticate`.
2. Reads its protected-resource metadata (RFC 9728) and its authorization server's metadata
   (RFC 8414 / OIDC), through the MCP SDK's own discovery functions, so it sees what `auth()` in the
   app sees.
3. With `--register`: registers a public client exactly as the app does (`client_name` "Lobstack",
   redirect `http://127.0.0.1:8787/oauth/mcp/callback`, `token_endpoint_auth_method: none`, PKCE S256),
   builds the authorization URL, and follows it without a browser to see whether it reaches a login or
   consent page. An advertised `registration_endpoint` is not the same as one that accepts us: Dropbox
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
