# Vendored brand marks

Marks for connectors that neither `developer-icons` nor `simple-icons` carries
in a form that reads at tile size. `scripts/gen-brand-icons.mjs` reads every
`<kind>.svg` here and emits it into `brandMarks.ts` alongside the other two
sources.

Each file is copied byte-for-byte from a published, openly licensed icon set.
None is redrawn or recoloured. The trademarks remain their owners'; the marks
are used nominatively, to say which service a connector reaches.

| File | Source | Licence |
| --- | --- | --- |
| `monday.svg` | `@iconify-json/logos` 1.2.15, `monday-icon` | CC0-1.0 |
| `metamask.svg` | `@iconify-json/logos` 1.2.15, `metamask-icon` | CC0-1.0 |
| `phantom.svg` | `@web3icons/core` 4.0.56, `svgs/wallets/branded/phantom` | MIT |
| `coinbase-wallet.svg` | `@web3icons/core` 4.0.56, `svgs/wallets/branded/coinbase` | MIT |
| `coinbase.svg` | `@web3icons/core` 4.0.56, `svgs/exchanges/branded/coinbase` | MIT |
| `ebay.svg` | `@thesvg/icons` 3.3.9, `ebay` | CC0-1.0 |
| `apollo.svg` | `@thesvg/icons` 3.3.12, `apollodotio` | MIT |
| `exa.svg` | `@thesvg/icons` 3.3.12, `exa` | MIT |
| `firecrawl.svg` | `@thesvg/icons` 3.3.12, `firecrawl` (its `light` variant: the orange flame; the default is white) | MIT |
| `tavily.svg` | `@thesvg/icons` 3.3.12, `tavily` | MIT |
| `apify.svg` | `@iconify-json/devicon` 1.2.69, `apify` | MIT |
| `salesforce.svg` | `@iconify-json/logos` 1.2.15, `salesforce` | CC0-1.0 |
| `attio.svg` | `@thesvg/icons` 3.3.12, `attio` (sizing attributes removed) | collection MIT; mark listed as "Trademark" |

## Vendor-published marks

The marks below are in none of the sets above. Each is the vendor's own
published file, taken from their site or press kit in October 2026 and used
nominatively, as everything here is. Where the vendor publishes a wordmark only,
the icon part is cut out of it unchanged; where a file needed something the
extractor cannot read, the change is named. Coordinates are rounded to at most
two decimals, which is invisible at tile size.

| File | Source | Change |
| --- | --- | --- |
| `lusha.svg` | lusha.com, `/wp-content/uploads/2026/08/lusha_icon.svg` | rounded |
| `mercury.svg` | mercury.com, `/icon.svg` | rounded to whole units (500-unit grid); dark-mode `<style>` dropped |
| `x402-bazaar.svg` | x402.org, `x402_logo.svg` | the X mark only, from the wordmark |
| `helius.svg` | helius.dev, `/favicon.svg` | each gradient flattened to its end colour |
| `heygen.svg` | heygen.com, `/images/heygen-logo.svg` | the icon only, from the wordmark |
| `ramp.svg` | ramp.com, the header wordmark | the mark only, from the wordmark |
| `clay.svg` | clay.com/press, the press-kit mark | none |
| `hunter.svg` | hunter.io, the header logo | the fox only; its flip-and-scale transform baked into the coordinates |
| `higgsfield.svg` | higgsfield.ai, the header logo | none |
| `moralis.svg` | Moralis brand kit (linked from moralis.com/brand), `[LightBG]Moralis.svg` | the icon only; gradients flattened, the thin highlight dropped |
| `ahrefs.svg` | `https://static.ahrefs.com/favicon.svg?v=2`, the favicon ahrefs.com serves (the "a" of the compact logo on ahrefs.com/logo) | none |
| `beehiiv.svg` | developers.beehiiv.com, the header logo, `…/assets/logo-light-mode.svg` | the hive only, from the wordmark; its full-canvas clip group dropped |
| `customer-io.svg` | brand.customer.io/docs/assets, the logo package (`customer-io-logos.zip`), `svg/logomark_spruce.svg` | none |
| `gong.svg` | gong.io, the header logo, `https://cdn.sanity.io/images/ww20clc6/production/0b50133901322a215dfcf2f3311fc378ffdaacd6-117x42.svg` | the starburst only, from the wordmark |
| `salesloft.svg` | salesloft.com, the header logo, `/images/rebrand/header/salesloft-logo-dark.svg` (its light-background version) | the burst only, from the wordmark; its full-canvas clip group dropped |
| `scrapio.svg` | scrap.io, the header logo, `https://d12hjhidykbav5.cloudfront.net/7a7a90f3-6a5a-4a70-a5d2-19bbb202a629/images/logo-black.svg` | the icon only, from the wordmark; each path's inline-style fill (the colour that renders) written as its `fill` |
| `typefully.svg` | `https://typefully.com/icon/safari-pinned-tab.svg`, the monochrome mark typefully.com serves | none |

The marks added in the last seven rows keep their coordinates unrounded; a
cut-out gets a square `viewBox` around the part kept. The usage terms found for
each, checked October 2026:

| File | Terms |
| --- | --- |
| `ahrefs.svg` | ahrefs.com/logo publishes the files for download: "Please do not alter the original files with filters or effects." |
| `beehiiv.svg` | No brand guidelines published; beehiiv.com/tou has no trademark clause. |
| `customer-io.svg` | brand.customer.io/docs/logo: the mark is used alone "for mark-only co-branding instances"; follow the misuse and clear-space rules. |
| `gong.svg` | gong.io/media-kit offers "official logos and guidelines" for download; gong.io/legal/notice-of-trademark-patent-rights lists the marks. |
| `salesloft.svg` | No brand guidelines published; salesloft.com/legal has none. |
| `scrapio.svg` | No brand guidelines published; scrap.io/terms has no trademark clause. |
| `typefully.svg` | No brand guidelines published; Typefully's terms of service have no trademark clause. |

Scrap.io and Salesloft each publish a white-on-dark logo that turns the
near-black part white, so the generator lets that part take the tile's ink
(`INHERIT_DARK_PARTS`), as it does for AWS. Gong's purple reads as dark to the
generator's luminance test, but gong.io's dark header keeps the mark purple, so
it keeps its colour (`KEEP_OWN_COLOUR`).

The files are vendored rather than installed because the three sets together
are over 150 MB for ten logos. To refresh one, copy the new file over the old
and re-run `node scripts/gen-brand-icons.mjs`.

The extractor reads `<path>`, `<circle>`, `<ellipse>` and `<rect>` elements with
a solid `fill`, and skips `<title>`. A file that needs anything else (gradients, `<use>`, transforms) fails
the generator rather than arriving half-drawn.

Four connectors still keep the drawn glyphs in `ConnectorIcon.tsx`:

- **pen.dev**: the nib is published only as a raster (`nav-nib.png`, and a PNG
  embedded in pen.dev's `favicon.svg` and docs logo). Tracing it would be a
  redraw.
- **ClimbX**: climbx.so publishes only PNGs (`logo_v2.png`, `icon.png`).
- **Fireflies**: every vector Fireflies publishes (`/images/logo.svg`,
  `/images/logo-full-color.svg`, the header logo) fills the mark with
  gradients. The extractor reads solid fills only, and a flattened mark would be
  a recolour.
- **ZoomInfo**: zoominfo.com publishes no brand guidelines, and its terms of use
  (zoominfo.com/legal/terms-of-use) say its trademarks and graphics may not be
  downloaded, modified or published. Its logomark is left out until ZoomInfo
  grants that.

Thirteen more, added 2026-12-30, have no mark yet and draw the generic plug:
granola, fathom, read-ai, superhuman, jotform, klaviyo, close, pandadoc, fal,
runway, descript, context7 and kiwi. None is in `simple-icons`,
`developer-icons` or any other package installed here, and nobody has yet looked
for a file each vendor publishes. `simple-icons` does have a `fathom`, but it is
Fathom Analytics, a different company from the meeting recorder: do not use it.
