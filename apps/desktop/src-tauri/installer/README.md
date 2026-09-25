# Installer artwork

The two bitmaps the Windows installer draws. Referenced from `tauri.conf.json`
under `bundle.windows.nsis`:

| file           | size (px) | where it appears                                  |
|----------------|-----------|---------------------------------------------------|
| `sidebar.bmp`  | 164 × 314 | the left panel of the Welcome and Finish pages    |
| `header.bmp`   | 150 × 57  | the header strip on every page in between         |

## The format is not negotiable

NSIS reads these with the Windows GDI bitmap loader, not an image library. They
must be **24-bit uncompressed Windows BMP** — no alpha channel, no colour
profile, no PNG-in-a-BMP-extension. A file that opens fine in every viewer you
own will still render as a black rectangle, or fail the build outright, if it
carries an alpha channel. `file sidebar.bmp` should say:

    PC bitmap, Windows 3.x format, 164 x 314 x 24

The dimensions are equally fixed: NSIS does not scale. A larger image is
cropped, a smaller one leaves the panel's background showing through.

## Regenerating them

    node scripts/gen-app-icons.mjs

That rebuilds both BMPs along with every other derived icon, and it is the only
supported way. **Do not export them by hand.** These two were the only assets the
pipeline did not cover, and they were the only two still carrying the pre-rebrand
mark — an export that lives in a document is an export that stops happening.

The script keeps this design intact and replaces only the glyph: the mark's box is
measured from the master, the ground behind it is rebuilt row by row from that
row's own pixels so the vertical gradient is reproduced exactly, and the bot is
fitted into the hole. The typography, spacing and hairline below are untouched
because they were never wrong.

## The design

Dark, because the app is, and because the wizard's own panel is white — the
strip is the only place the brand gets to speak.

- The mark is the bot, from `../icons/source/mark.png`, sitting in a soft pool of
  light so it reads as placed rather than pasted.

  It used to name `packages/ui/public/brand/lobstack-mark-light-128.png` — the
  folded company "L" — and that file was deleted when the product got its own
  mark. So this document described a pipeline whose source no longer existed,
  while both panels went on shipping the old glyph for months. That is the whole
  reason the step is automated now rather than described.
- **LOB BOT** leads and *BY LOBSTACK* follows: the title bar already says "Lob
  Bot Setup", so the panel answers the question that one does not.
- Type is Geist, the product typeface, letter-spaced by hand — there is no
  tracking control at this size that does the job automatically.
- Colours are the brand tokens from `packages/ui/src/styles/tokens.css`:
  `--bg #0a0a0b`, `--text #f4f4f5`, `--text-faint #8b8b92`, `--border #26262b`.
- The right-hand hairline is drawn after downsampling, so it stays exactly one
  pixel wide against the wizard's white panel instead of blurring into it.

## Editing

`src/sidebar@4x.png` and `src/header@4x.png` are lossless masters at four times
the final size. Edit those, resample with a high-quality filter (Lanczos), and
export to 24-bit BMP at the exact dimensions in the table above. Nothing reads
the masters at build time — they exist so the artwork has a source rather than
being a binary nobody can change.
