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
| `context7.svg` | `@thesvg/icons` 4.1.11, `context7` | CC0-1.0 |
| `fal.svg` | `@thesvg/icons` 4.1.11, `fal` | MIT |
| `amplitude.svg` | `@iconify-json/logos` 1.2.21, `amplitude-icon` | CC0-1.0 |
| `descript.svg` | `@iconify-json/logos` 1.2.21, `descript-icon` | CC0-1.0 |
| `openrouter.svg` | `@iconify-json/logos` 1.2.21, `openrouter-icon` | CC0-1.0 |
| `runway.svg` | `@iconify-json/logos` 1.2.21, `runway-icon` (its default black written as a `fill`) | CC0-1.0 |
| `granola.svg` | `@thesvg/icons` 4.1.11, `granola` (full-canvas clip group dropped) | collection MIT; mark listed as "brand-use" |
| `honeycomb.svg` | `@thesvg/icons` 4.1.11, `honeycomb` (the hexagons only, from the wordmark; style fills written as `fill`) | collection MIT; mark listed as "Fair Use" |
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

## Added 2026-12-30, from each vendor's own site

Nobody has looked for the usage terms of these yet.

| File | Source | Change |
| --- | --- | --- |
| `agentmail.svg` | agentmail.to, the header logo | the mark only, from the wordmark |
| `brightdata.svg` | docs.brightdata.com, `favicon.svg` | none |
| `close.svg` | developer.close.com, `close-logo-color-atom.svg` | its full-canvas mask dropped |
| `coingecko.svg` | docs.coingecko.com, `favicon.svg` | none |
| `consensus.svg` | consensus.app, `/favicon.svg` | none |
| `fathom.svg` | fathom.ai, `logo-wordmark-new.svg` | the mark only, from the wordmark |
| `jotform.svg` | jotform.com, `/resources/assets/svg/jotform-icon-transparent.svg` | its empty margin cropped |
| `klaviyo.svg` | klaviyo.com, the header flag | drawn there in strips so it can wave; here once |
| `mailerlite.svg` | developers.mailerlite.com, `/logo.svg` | the "lite" bubble only, from the wordmark |
| `monid.svg` | monid.ai, `/favicon.svg` | its move-and-scale transform baked into the coordinates |
| `motherduck.svg` | motherduck.com, `/docs/img/logo.svg` | the duck only, from the wordmark |
| `pandadoc.svg` | pandadoc.com, the header logo | the square only, from the wordmark |
| `productboard.svg` | productboard.com, `/favicon.svg` | none |
| `readwise.svg` | readwise.io, `logo-standalone-dark.svg` | its blend mode dropped |
| `superhuman.svg` | superhuman.com, `superhuman-icon.svg` | its light-page colour written as the `fill`; the app's ink takes over on dark, as theirs does |
| `tally.svg` | tally.so, `/favicon.svg` | its named black written as `#000` |
| `treg.svg` | treg.to, `/favicon.svg` | comments dropped |
| `whimsical.svg` | whimsical.com, `/_next_public/brand/logo-color.svg` | the mark only, from the wordmark; its gradient flattened to the middle colour, its shadow dropped |

Jotform's corner and Whimsical's outline are near-black and take the tile's ink
(`INHERIT_DARK_PARTS`), so they show on dark; Jotform's own white logo does the same.

## Pictures: `scripts/brand-images/`

A mark published only with gradients, or only as a PNG, is shown whole, as a
picture. Nothing in it is traced or flattened.

| File | Source | Change |
| --- | --- | --- |
| `circleback.png` | circleback.ai, `/apple-touch-icon.png` | made smaller, 1024 to 192 pixels |
| `climbx.png` | climbx.so, `apple-icon.png` | none |
| `fireflies.svg` | fireflies.ai, `/images/logo-full-color.svg` | the mark only, from the wordmark |
| `kiwi.png` | images.kiwi.com, `android-icon-192x192.png` | none |
| `lemlist.svg` | lemlist.com, `lemlist-logo.svg` | the mark only, from the wordmark |
| `lovable.svg` | `@iconify-json/logos` 1.2.21, `lovable-icon` (CC0-1.0) | none |
| `metricool.png` | metricool.com, its 192-pixel site icon | none |
| `pen-dev.png` | pen.dev, `/favicon-96x96.png` | none |
| `raindrop.svg` | help.raindrop.io, `favicon.svg` | sizing attributes made a `viewBox` |
| `read-ai.svg` | read.ai, `ReadAILogo_HorizontalLockup_Color_BlackText.svg` | the mark only, from the wordmark |

## No logo, no app

Every app the Store offers shows its company's own logo, and
`packages/server/src/connectors/catalog.test.ts` fails when one doesn't. Without
one, an app is marked `legacy` and is not offered.

- **ZoomInfo** is hidden for that: its terms of use
  (zoominfo.com/legal/terms-of-use) say its trademarks and graphics may not be
  downloaded, modified or published.
- `simple-icons` has a `fathom`, but it is Fathom Analytics, a different company
  from the meeting recorder: do not use it.
