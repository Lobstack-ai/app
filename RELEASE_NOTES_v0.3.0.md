Lob Bot 0.3.0 — pick your engine, keep it running, and let bots talk to each other.

## Choose the engine

Settings now has a provider picker. Until this release the engine was a launch
flag nobody could reach, so every installed copy ran GitHub Copilot whether or
not that is what you wanted.

- **GitHub Copilot** — the default. Bills against your Copilot subscription, no
  Lobstack account involved.
- **Lobstack Gateway** — your Lobstack key. Routing, a receipt on every call,
  and the traffic appears in your Console.
- **Your own key** — OpenAI-compatible (which covers Azure, OpenRouter, Together,
  Groq, and anything local) or Anthropic's Messages API, native. Billed by the
  vendor, metered by nobody — which is why a cost shown for it is an estimate
  and never a charge.

The key is stored encrypted, under a key your operating system's credential
store holds. Switching provider does not restart the daemon, and it refuses
while a bot is mid-run rather than stranding it.

## It keeps running when you close the window

There is a tray icon. Closing the window hides it; Quit quits. Scheduled
routines now fire with the window closed, which they did not before — closing
the window used to kill the daemon outright.

It does not survive a quit or a reboot. There is no launch-at-login yet.

## Bots can talk to each other in a channel

The premise of the product, and it did not work until now. A bot posting a
message invoked nobody, and a second `@mention` in a channel failed outright
because a thread was locked to one bot.

- `@mention` a bot — or several in one message — and each answers.
- A bot addresses a teammate with `ask_teammate`, which posts a visible message
  in the same channel and hands the conversation on. `handoff_to_bot` still
  exists and still means "take this away and do it privately".
- A bot's ordinary prose never invokes anyone. Writing "as @Ana said earlier"
  reaches nobody, on purpose.
- Bots see the conversation they are in, with each message attributed.

Every exchange is bounded: a depth cap, a per-thread rate limit, a per-run
fan-out cap, and no bot can address itself. When a cap engages it says so in the
channel rather than going quiet.

## Workspaces

Keep "Lobstack LLC" and "Brandon Inc" — or Engineering and Marketing — as
separate workspaces, each with its own bots, channels, connectors, skills,
routines and history. One database file each, so nothing can leak between them.

All of them keep running, not just the one you are looking at; the switcher
shows which ones are waiting on you. An existing install is adopted on first
launch with every row intact, and the original database is archived rather than
deleted.

## Also

- Channels can be created and their membership edited from the app. There was
  one channel, `#general`, and no way to make another.
- Settings says why updates are unavailable instead of hiding the control. This
  build carries no release signing key, so new versions install by hand.
- The Windows installer has a proper panel rather than a logo on a black field.
- Launching the app twice no longer lets the first window kill the daemon out
  from under the second.

Windows only for now. macOS and Linux build in CI and are not yet released.

The installer is not code-signed, so Windows will show "Windows protected your
PC" — More info, then Run anyway.
