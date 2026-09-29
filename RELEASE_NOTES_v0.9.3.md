A fix for bots that got stuck posting a document.

## Fixed

- **A bot no longer loops when it posts a long document.** A bot writing a long report could run out of room partway through, so the document arrived cut off. It then tried again the same way until it gave up after twelve tries, and you paid for each one. Now:
  - Bots on Lobstack get twice as much room for each reply.
  - If a reply is still cut off, nothing runs and no approval is asked. The bot is told what happened and to post the document shorter or in parts.
  - If a bot hits the same error three times in a row, it stops and tells you why, instead of trying again.
- **What a bot says between steps is easier to read.** A bot's messages from one step to the next were run together with no space. They're now separate paragraphs.

## Upgrading

No database migrations in this release. Your bots, threads, keys and settings are untouched.
