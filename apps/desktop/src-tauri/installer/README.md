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

## The design

Dark, because the app is, and because the wizard's own panel is white — the
strip is the only place the brand gets to speak.

- The mark is `packages/ui/public/brand/lobstack-mark-light-128.png`, used as
  published rather than redrawn, sitting in a soft pool of light so it reads as
  placed rather than pasted.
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
