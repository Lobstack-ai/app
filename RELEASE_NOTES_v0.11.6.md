Images and videos your bots generate now show up in the app, links in messages open, and bots no longer stand in their own drawings for a tool's output.

## Generated media, in the app

When a connector such as Higgsfield makes an image or a video, Lobstack now downloads it, puts it under the bot's reply as a file, and opens it in the canvas. Before, you got a link to open somewhere else.
- Videos play in the canvas with normal controls and never start on their own.
- Only ordinary web addresses are downloaded, never addresses on your own computer or network, and a file has to really be an image or a video to be kept.
- Images up to 25 MB and videos up to 64 MB are kept. Anything larger stays a link.
- From the canvas's ⋯ menu: **Open in Your Browser** and **Copy Link**.

Bots are now told plainly: never redraw or swap in a picture for something a tool generated, never say a tool made something it didn't, and say so when a generation fails.

## Links that open

A link in a bot's message used to do nothing in the desktop app, and a bare web address wasn't a link at all.
- A link to an image or video opens a preview in the canvas.
- A link to a file already in the conversation opens that file.
- Anything else opens in your normal browser.
- If a preview can't be shown, the canvas says why and offers **Open in Your Browser**.

## Getting ready for signed installers

The release process can now sign the Mac app and the Windows installer as soon as Lobstack's certificates are in place. This release is still unsigned: Windows may warn on the first run, and macOS asks you to allow it once in Privacy & Security.

## Upgrading

Your bots, threads, keys and settings are untouched. Nothing in the database changes.
