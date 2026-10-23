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

The files are vendored rather than installed because the three sets together
are over 150 MB for ten logos. To refresh one, copy the new file over the old
and re-run `node scripts/gen-brand-icons.mjs`.

The extractor reads `<path>`, `<circle>`, `<ellipse>` and `<rect>` elements with
a solid `fill`, and skips `<title>`. A file that needs anything else (gradients, `<use>`, transforms) fails
the generator rather than arriving half-drawn.

pen.dev, ZoomInfo and Scrap.io still keep the drawn glyphs in
`ConnectorIcon.tsx`.
