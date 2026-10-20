# Contributing

Thanks for looking. This is early software with a small number of load-bearing
decisions; the notes below are the ones worth knowing before you change
anything.

## Getting set up

```bash
pnpm install
pnpm dev        # daemon on :8787, client on :5173
```

`pnpm dev` runs the daemon with `--dev`, which lets the Vite page on `:5173`
connect on loopback without the token. Everything else — the packaged app, the
container, a daemon you start with `pnpm --filter @harness/server start` —
requires the token on every connection.

A fresh data directory starts on the Lobstack Gateway and shows **Sign in with
Lobstack** (an install from before 0.6 stays on Copilot — see the README). To
work without any account, start it as `HARNESS_ENGINE=mock pnpm dev`: a local
engine that needs no credentials and behaves like the real one, including
suspending on approvals. Every test and script already asks for it.

## Before you open a pull request

```bash
pnpm typecheck
pnpm test
pnpm spike      # P0: an approval must survive the death of its process
```

CI runs all three plus a container build that boots the image and waits for it
to answer.

## The rules that are not negotiable

These are the ones where a well-meaning change causes real damage.

**No vendor type crosses `AgentRuntime`.** `packages/runtime` is the only place
that imports `@github/copilot-sdk`. Everything above it speaks six methods. If
you find yourself importing an SDK type into the orchestrator, the store or the
client, stop — that seam is what makes the engine replaceable and the licensing
question survivable.

**Read-only is never inferred from a tool name.** It comes from the runtime's
own flag on the permission request. Guessing is a security bug wearing a
convenience hat.

**Every run reaches a terminal state exactly once, and every suspended
permission is answered by somebody.** Those two invariants are stated at the top
of `orchestrator.ts` and most of the awkward code there exists to hold them. A
run stuck in `running` is an agent that looks busy forever; an unanswered
permission wedges a session on a promise that never settles.

**Secrets never reach the database.** Connector rows store a `credentialRef`;
the value lives in the vault. Model and tool output is redacted *on write*, not
on display, because the transcript is a local file today and a shared database
later.

**Branding lives in `product.config.json`.** Nothing else names the product. A
test asserts that seeded content does not bake the name in.

## The design system

`packages/ui/src/styles/tokens.css` is the brief, and it explains its own
reasoning. Two rules matter most: no component stylesheet writes a colour
literal, and mono type appears only where the content genuinely is code. If you
are reaching for an uppercase mono label, the answer is almost certainly a
sentence in the sans face.

## Recording the UX flows

```bash
pnpm --filter @harness/ui build
node scripts/record-flows.mjs
```

This drives a real daemon and captures every screen step by step into
`docs/flows/`. If your change alters a flow, re-record it — the frames are the
review surface for interaction changes that a diff cannot show.

## Commit messages

Say what changed and why it matters. If you fixed a bug, say what it would have
done to a user. The commit log is the closest thing this project has to a design
history.
