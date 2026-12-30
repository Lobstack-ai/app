Bots that know what they can do, connectors that work on any computer, and errors that say what to do.

## Bots

Bots now know what they can do on your computer, and ask for exactly what they need with one click.
- Each bot is told, at the start of every run, what it actually has: whether a repository is bound and where its working copy is, which connectors are read-only, and whether it may use your screen. It no longer guesses.
- When something is missing, the bot asks once with a card: Add repository, Allow changes (for a read-only connector such as GitHub), or, as a last resort, Yes, for this run to control your screen. After you say yes, it carries on by itself.
- Add repository copies a private GitHub repository with the GitHub account you already connected. You don't need to set up Git sign-in separately.
- Bots no longer reach for your screen to do things they have tools for. Desktop control (Labs) is off until you say yes in that run or ask for it in your message, and a click outside the app you allowed, such as on the taskbar, is refused.
- Bots stop saying "You're right!" when they aren't, and stop offering a list of options when they're blocked. They say the one fix.

## Connectors

Connectors now start on computers that don't have Node installed.
- Lobstack ships its own copy of Node, but connectors weren't using it, so on a computer without Node every connector stopped with "Connection closed". They use Lobstack's own copy now.
- On networks with a proxy or a company certificate, connectors now use the same network settings as the rest of your computer. Before, their first download could fail there while everything else worked.
- When a connector can't start, the card says why in a sentence, such as "Lobstack couldn't download this connector" or "Your security software blocked the connector from starting". Choose Show details to see exactly what the connector printed. Send a report includes the details too.
- The first test of a connector downloads it, which on Windows can take a minute or more. The card says so, and it now waits up to five minutes instead of giving up after twenty seconds.

## GitHub

The GitHub connector now goes through GitHub's own server.
- Nothing to download and nothing to install. Your existing token keeps working, so there is nothing to re-enter. Press Test connection once to check it.
- It's still read-only unless you turn on Allow changes.

## Adding a repository

On a computer without Git, adding a repository used to say "Not found" about a repository it never checked. Now it says Git is needed, with a link to install it.
- On Windows, after you install Git for Windows, try again. You don't need to restart Lobstack.

## Also

- Lobstack's wording now names only the US model companies it uses.

## Upgrading

Your bots, threads, keys and settings are untouched. GitHub connectors move to GitHub's server on their own. An installed copy updates itself as before.
