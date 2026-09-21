Two new ways to say something to a bot: hand it a file, or just talk.

## Show a bot what you are looking at

Drag a screenshot into the composer, paste one, or pick a file. Images go to
the bot as images. Text files — logs, CSVs, configs, source — are folded into
the message, so they work on every engine, including ones that cannot see a
picture at all.

A PDF or a Word document is **refused**, with a sentence saying why. That is
deliberate, and it is the part worth explaining: a PDF that reaches a model as
nothing at all produces a confident answer about an empty document, and
neither you nor the bot can tell that is what happened. A refusal is the
honest third option.

Files are stored under their own content hash, so the name you chose never
touches the filesystem, and they are served back under a type that cannot
choose how your machine renders them.

## Hold the microphone and talk

There is a microphone beside Send. Hold it, say what you want, let go. What
you said appears in the message box as text, for you to read and edit.

**It is never sent for you.** Speech recognition is wrong often enough about a
name or a number that sending on release would mean a bot acting on a sentence
nobody checked.

Everything happens on your machine. The first time you use it, Lob Bot
downloads a speech model (about 42 MB) and the runtime to execute it (about
34 MB), and after that nothing leaves your computer — no audio is uploaded, and
the app is built with remote model fetching switched off so that stays true
even if a file goes missing.

The button is quiet until you use it. Nothing is downloaded, and nothing is
added to the app's size, unless you hold it down.

## Fixed: Macs could never update themselves

Every Mac that has installed Lob Bot could check for updates, be told there
were none, and be right — because no macOS release has ever carried an update
payload. Windows and Linux always did.

The builds asked Tauri for a `.dmg` and never for the `.app` archive the
updater actually installs, so the macOS leg produced installers, signed
nothing, and reported success. The release check counted signatures across the
whole build, which on the macOS runner was zero, and zero was an allowed
answer.

Both are fixed: the payload is produced, and the check now asks each platform
for the specific file that platform installs rather than counting.

**If you are on a Mac, this release still has to be installed by hand** — the
copy you are running has no update payload to be offered. From v0.4.0 onward,
Macs update themselves like everything else.

## Also in this release

- Three more connectors, and real logos in the catalogue.
- The browser connector downloads the browser it needs, and says what went
  wrong in words you can act on when it cannot.
- Notion's token reached the server under the wrong name and Drive never
  started; both fixed.
- Bots talking to each other now say so in the thread, and a conversation that
  is stopped says which brake stopped it.
