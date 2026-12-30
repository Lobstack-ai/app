Bots get a browser and a way to hand you files. The app starts telling you when
there is an update. And several things that looked like they worked now either
work or say that they don't.

## You will be told when there is a new version

Everything needed to update has been in the app for months — the signing, the
manifest, the download, the install. Nothing ever *told* anyone. The check ran
only when somebody went looking for the button, which means a person on an old
version stayed on it.

There is now a notice, eight seconds after launch and every six hours after
that. "Later" is remembered against that exact version, so declining 0.5.1 does
not mean being asked about 0.5.1 again tomorrow — and it says nothing about
0.5.2. Settings also shows which version you are on, which it never has.

**This does not reach you on 0.4.11.** The notifier ships *in* 0.5.0, so the
upgrade to it is still a manual one: Settings → Updates → Check for updates.
From here on it is automatic.

## Every bot has its own browser

Lob Bot has been able to drive a real Chromium — navigate, read, click, type,
screenshot — for several releases. What it could not do was give two bots
separate ones. The browser profile was a property of the *connector*, so every
bot pointed at it shared one cookie jar: signing in as one account signed in all
of them, and two bots browsing at the same time collided over Chromium's lock on
the profile directory and one of them simply failed.

Each bot now gets its own profile, derived from its id. Separate logins,
separate cookies, no collision.

**Bots that were signed in will need signing in again, once.** The profile
directory moves, and the old one is deliberately *not* copied forward — copying
it would duplicate one set of credentials into every bot, which is the exact
thing this change removes. A bot that hits a login wall will tell you the command
to run.

A related bug went with it: the instruction a bot gives you at a login wall has
never included `--profile`, so it said "the same profile" while printing a command
that opened a different one. Already wrong for any custom profile; with per-bot
profiles it would have been wrong every time.

### And bots can now see their own screenshots

`browser_screenshot` captured a real image and the runtime threw the pixels away
at the boundary, handing the model the literal text `[image image/png]`. A bot
could take a screenshot and could not look at it. It can now, and the screenshot
also lands in the conversation as a file you can open.

**Not on the Copilot engine.** Copilot's SDK runs its own tool loop and does not
pass through the part of the daemon that was fixed, so screenshot vision works on
the Lobstack Gateway and your-own-key engines and behaves as before on Copilot.

## Bots can hand you files, and read the ones you send

A bot can put a file into the conversation — a PDF, a spreadsheet, an image, a
video, whatever it made — and you get it as something you can open and download.
It calls `post_file`, and like everything else it does, it waits for you unless
you have said otherwise.

Going the other way: send a bot a **PDF or a Word, Excel or PowerPoint file** and
it can read it. The daemon pulls the text out when the file arrives and gives the
bot that, which is what lets this work without the rule against handing raw
binary to a model bending anywhere. A scanned page with no text in it is refused
at the moment you attach it, saying it is probably a scan and to send a
screenshot of the page you want read — rather than being discovered later by a
bot that has to explain it.

Two honest limits. A bot with **no repository bound** can post text it writes but
cannot produce a PDF, because generating one needs to run a command and commands
are only available to a bot with a repository. And the original of a document you
send is not kept for re-download — you have the file you sent.

## A connector check now actually checks

Pressing Check started the connector's server and listed its tools. That proves a
server starts and says nothing about whether the credential you typed is any
good. A wrong Notion token produced "Connected. 24 tools." and then a 401 on the
first real use. Worse, a connector nobody had ever checked showed **Ready, in
green**, because that only ever meant the stored configuration parsed.

A check now gives one of four answers, and they are kept apart: the service
answered and accepted the credentials; it answered and refused them; nothing
answered at all; or the configuration was refused before anything was contacted.
For the nine hosted services it asks the service itself with the lightest
authenticated read it has. Every row shows when it was last tested, and one that
never has says so in a quiet tone rather than a green one.

## Things that said they worked, and didn't

**Light and Heavy models are switched off and labelled.** The bot drawer offered
three model tiers with a hint saying this was "the setting that decides the bill".
Nothing read Light or Heavy — every run used the primary model. They are disabled
and marked coming soon rather than quietly wired to a guess, because routing
somebody's spend on an invented heuristic is worse than not routing it. What you
had chosen is kept.

**Routines missed while the app was closed are shown, not run.** Routines only
fire while Lob Bot is running, and a closed laptop meant a schedule simply did
not happen, silently. The app now counts what it missed and tells you, and you
decide. A laptop that slept with the app open still catches up as before.

**Unsigned builds say they are unsigned.** The release pipeline imported a Windows
certificate and exported a path that Tauri v2 does not read — so the day a
certificate arrived, the build would have shipped unsigned and said nothing,
because unsigned is a supported state. Signing is now configured properly and
turns on the moment the certificates exist. Until they do, Settings → Updates says
this build is not code-signed and why, so the operating system's warning is not
the first you hear of it.

This build is **not signed** — checked, not assumed: the repository holds the
updater's own signing key and the update endpoint, and no operating-system code
signing certificate for either platform.

## Prompt injection

Still unsolved, and now at least accounted for. Tool results went into the model's
context as plain text indistinguishable from your instructions; they are now
delimited as data on every engine the daemon drives. A regex — no model, no
network — flags output that reads like instructions, and the approval card tells
you when a call was prompted by something a tool said rather than by you.
`docs/THREAT-MODEL.md` says what each part does and does not cover.

## Memory has a budget you can see

A bot's notes grow every time it uses `remember`, and they are sent on every turn
of every conversation, which is real money. There is now a budget per workspace,
pinned notes survive it, and you can see exactly what is being sent.

## Smaller

- **Settings is about half as tall.** The engine picker and the model price table
  collapse, and the page's closing paragraphs went from 172 words to 14. One of
  those paragraphs was also wrong: it said moving vault keys into the operating
  system's credential store was still to do, and that has been how it works for
  some time.
- **The bar above a conversation** had five controls at five different heights, in
  three type sizes and three different button styles; on a phone two of them took
  40 of the 44 available pixels. They are one control at one height now.
- **The repository panel** has a close button, responds to Escape, and shows you
  something while it is loading instead of an empty list that reads as "you have
  no repositories".
- **A file posted by a later run** lands under that run, rather than under the
  first run in the conversation and against its limit.

## Upgrading

Five database migrations run on first launch. They are forward-only: this
version can open a workspace made by an older one, and an older version cannot
open a workspace once 0.5.0 has opened it. Your threads, bots and connectors come
across; nothing is rewritten.
