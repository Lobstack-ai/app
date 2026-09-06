# Security

## Reporting

Please report vulnerabilities privately through GitHub's "Report a
vulnerability" button on the Security tab rather than opening a public issue.

## What this software is, security-wise

An honest statement of the threat model, because the product runs agents that
hold your credentials and take actions on your behalf.

**The token is the whole authentication story.** There are no accounts and no
per-user isolation. Anyone who can reach the daemon's address and holds the
token can read every thread and act as every bot. Treat the URL the banner
prints exactly like a password.

**Off loopback, the token is mandatory.** On loopback, an `Origin` check is
enough because only pages already on your machine can reach the socket.
WebSocket connections are not subject to CORS, so without that check any page
you visited could drive the daemon — and since a custom MCP connector is a
command line, that would be remote code execution as you.

**Credentials are in a vault, not the database.** Connector rows store a
pointer; the secret is encrypted at rest with a key in a separate `0600` file.
This is the local-first version. The production path is the OS keychain, and
`SecretVault` is the seam that swap happens behind.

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

- No multi-user support, no per-user isolation, no audit of who did what beyond
  the approval trail.
- No rate limiting on the socket.
- The daemon trusts the machine it runs on.

## What this app can reach

`docs/THREAT-MODEL.md` is the straight answer: what a workspace can touch, what
leaves your machine, what an attacker gets from each file on disk, and what we
deliberately do not defend against. Read it before pointing this at anything you
care about.
