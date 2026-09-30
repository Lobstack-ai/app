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

The files are vendored rather than installed because the three sets together
are over 150 MB for six logos. To refresh one, copy the new file over the old
and re-run `node scripts/gen-brand-icons.mjs`.

The extractor reads `<path>`, `<circle>` and `<ellipse>` elements with a solid
`fill`. A file that needs anything else (gradients, `<use>`, transforms) fails
the generator rather than arriving half-drawn.

HeyGen, Higgsfield and pen.dev are in none of these sets and keep the drawn
glyphs in `ConnectorIcon.tsx` until a licensed source for their marks is found.
