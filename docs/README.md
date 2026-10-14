# Screenshots

> Captured in September 2026, before the app was called Lobstack and before
> the 0.11 layout. They show the approval flow, not today's screens.

All captured at real viewport sizes against a live daemon running the mock
engine — not fixtures, not mockups. Regenerate the desktop set with `pnpm smoke`
while the daemon and a UI preview are running.

| File | What it shows |
| --- | --- |
| `ui-thread-dark.png` | A thread with a run expanded into its step trace: mono ordinal gutter, kind glyph, model, latency and cost aligned in tabular figures, and the latency meter in the run bar |
| `ui-approval-dark.png` | A pending write approval with its diff, the run bar reading `WAITING`, and the amber pip and rail badge |
| `ui-thread-light.png` | The same thread in light mode — a separately tuned palette, not an inversion |
| `ui-inbox.png` | The cross-agent approval inbox |
| `ui-spend.png` | Month-to-date spend by agent and by model |
| `ui-mobile.png` | The phone layout: collapsed rail, full-width thread, approval card usable one-handed |
| `p3-thread-dark.png` | The same app served by the containerised daemon at a single URL, reached with a token |
| `p3-approval-dark.png` | An approval in that deployment |
| `p3-mobile.png` | The deployment on a phone — the 6am "approve it from bed" case |
