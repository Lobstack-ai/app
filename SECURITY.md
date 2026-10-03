# Security

## Reporting

This repository is private, so report through the organisation's public
intake, where only the Lobstack team can see it:
**[Report a vulnerability](https://github.com/Lobstack-ai/.github/security/advisories/new)**.
Please do not open a public issue. What to include, what to expect and the
disclosure window are in the [org security policy](https://github.com/Lobstack-ai/.github/blob/main/SECURITY.md).

## What this software is, security-wise

An honest statement of the threat model, because the product runs agents that
hold your credentials and take actions on your behalf.

**A token is the whole authentication story.** There are no accounts. On a
shared server each person can have their own token (`lobstack-server token
add <name>`); only its SHA-256 is stored, and only the person who started a run
can approve it. There is still one trust level: anyone with a token can read
every thread and use every connector. Treat the URL the banner prints exactly
like a password.

**Off loopback, the token is mandatory.** On loopback, an `Origin` check is
enough because only pages already on your machine can reach the socket.
WebSocket connections are not subject to CORS, so without that check any page
you visited could drive the daemon — and since a custom MCP connector is a
command line, that would be remote code execution as you.

**Credentials are in a vault, not the database.** Connector rows store a
pointer; the secret is encrypted at rest (AES-256-GCM). In the desktop app the
key comes from the operating system's credential store, so a copied home
directory or backup is useless without it; under `pnpm dev` and in the
container the key is a separate `0600` file. One key covers the whole vault.

**Browser profiles are the largest practical exposure.** A profile holds live
session cookies for whatever you signed into, in plaintext on disk, protected
by file permissions only. That is a bigger deal than anything the vault guards.
Use one profile per account.

**The browser allowlist is a real control, and it has a real limit.** Top-level
navigation is checked three times, including on arrival, because a server-side
redirect does not re-enter the route handler. Sub-resource requests are *not*
filtered — the allowlist says where the browser can be steered, not what a page
can send once it is there.

**Approvals are the safety mechanism, so read them.** A run pauses before
anything that changes the world, and the card shows the exact call and its
arguments. "Allow for this session" is scoped to the session and dies with it;
it never survives a restart, and it is deliberately overridden during unattended
runs, because a decision made with a human watching is not standing authority to
act unwatched at 6am.

## Known limits

- One trust level on a shared server: per-person tokens, but everyone with
  access reads every thread and uses every connector.
- Wrong tokens are rate limited per address (five a minute locks that address
  out, doubling up to 15 minutes); nothing else on the socket is.
- One vault key, not one credential-store entry per secret.
- Builds are not code-signed yet.
- The network jail for commands is Linux only.
- The daemon trusts the machine it runs on.

## What this app can reach

`docs/THREAT-MODEL.md` is the straight answer: what a workspace can touch, what
leaves your machine, what an attacker gets from each file on disk, and what we
deliberately do not defend against. Read it before pointing this at anything you
care about.
