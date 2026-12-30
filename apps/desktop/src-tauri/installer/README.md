# Installer artwork

The two bitmaps the Windows installer draws. Referenced from `tauri.conf.json`
under `bundle.windows.nsis`:

| file           | size (px) | panel (points) | where it appears                                  |
|----------------|-----------|----------------|---------------------------------------------------|
| `../icons/icon.ico` | 16 to 256 | title bar | the icon of the installer and, set apart since 0.12.2, the uninstaller (left out, NSIS draws its own red one) |
| `sidebar.bmp`  | 328 × 628 | 164 × 314      | the left panel of the Welcome and Finish pages    |
| `header.bmp`   | 300 × 114 | 150 × 57       | the header strip on every page in between, at its LEFT end (the template does not set `MUI_HEADERIMAGE_RIGHT`) |

Both are drawn at **twice** the panel size. The installer is per-monitor DPI
aware and MUI stretches each bitmap to its control, so 1x art was upscaled, and
soft, on every 150% and 200% screen. At 2x it is exact at 200% and only shrunk
at 100%.

## The format is not negotiable

NSIS reads these with the Windows GDI bitmap loader, not an image library. They
must be **24-bit uncompressed Windows BMP** — no alpha channel, no colour
profile, no PNG-in-a-BMP-extension. A file that opens fine in every viewer you
own will still render as a black rectangle, or fail the build outright, if it
carries an alpha channel. `file sidebar.bmp` should say:

    PC bitmap, Windows 3.x format, 328 x 628 x 24

Keep the 2:1 ratio to the panel exactly: MUI stretches to fit, so any other
proportion distorts.

## Regenerating them

    node scripts/render-brand-art.mjs

That draws both panels as HTML pages in Playwright's Chromium -- the brand
typeface, the brand tokens, the mark as an image -- screenshots them at four
times the final size into `src/*@4x.png`, resamples with Lanczos, and writes the
24-bit BMPs. It also draws the app tile that `scripts/gen-app-icons.mjs` derives
every icon from, so after a change to the mark run both, in that order.
**Do not export them by hand.** An export that lives in a document is an export
that stops happening.

The product's name is drawn into these pixels. Until 0.8.0 they said "LOB BOT",
and the old pipeline could only swap the glyph inside a master somebody had
exported once, so the name was the one part of them nobody could change. Now it
is `NAME` at the top of the script.

## The design

Dark, because the app is, and because the wizard's own panel is white -- the
strip is the only place the brand gets to speak.

- The mark is the flat white Lobstack symbol, `../icons/source/symbol.svg`, in a
  soft pool of light so it reads as placed rather than pasted.
- **Lobstack**, and under it the brand's short line, *Does the work. Asks
  first.* (`LINE_1` and `LINE_2` in the script).
- Type is Geist, the product typeface, from `packages/ui/public/fonts`;
  `lobstack.ai` at the foot is JetBrains Mono.
- Colours are the brand tokens from `packages/ui/src/styles/tokens.css`:
  `--text #f4f4f5`, `--text-faint #8b8b92`, `--border #26262b`, over the same
  vertical fall from `#16161a` to near-black the earlier art had.
- The right-hand hairline (sidebar) and bottom hairline (header) are drawn
  after downsampling, so they stay exactly one pixel wide against the wizard's
  white panel instead of blurring into it.

## Editing

Edit the pages in `scripts/render-brand-art.mjs` and run it. The `src/*@4x.png`
masters are its output, kept so the art can be looked at without a browser;
nothing reads them at build time.
