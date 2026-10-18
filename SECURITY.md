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

**The token is mandatory on every connection, loopback included.** The
desktop app makes a new one at every launch, hands it to the daemon down a
pipe and to the window over the app's own IPC, and never writes it to disk.
An `Origin` check still runs as a second gate — WebSocket connections are not
subject to CORS, so without it any page you visited could try — but an origin
alone is not a way in: a browser cannot forge `Origin`, and every other program
on the machine can. Only `pnpm dev` (development mode, loopback only) lets a
page on the Vite origins in without the token.

**Credentials are in a vault, not the database.** Connector rows store a
pointer; the secret is encrypted at rest (AES-256-GCM, each entry bound to its
name). In the desktop app the key lives only in the operating system's
credential store — the old `vault.key` file is deleted once the vault is
re-encrypted — so a copied home directory or backup is useless without it.
Under `pnpm dev`, in the container, or when the credential store is unavailable
the key is a separate `0600` file, and Settings says so. One key covers the
whole vault.

**Browser profiles are the largest practical exposure.** A profile holds live
session cookies for whatever you signed into. On Windows, and for profiles
created since 2026-10-17 on macOS and Linux desktops, they are encrypted under a
key from your OS account; older profiles, and any in the container, are
protected by file permissions only (the data folder is owner-only). That is a bigger deal than anything the vault guards.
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
