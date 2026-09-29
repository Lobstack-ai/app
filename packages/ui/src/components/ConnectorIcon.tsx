import type { SVGProps } from 'react';
import { Plug } from './Icon.js';
import { brandMark } from './brandMarks.js';

/**
 * Real vendor marks where there is a vendor, drawn glyphs where there is not.
 *
 * THIS FILE USED TO SHIP GREY SILHOUETTES, AND THAT WAS THE BUG.
 *
 * Every mark was flattened to `currentColor` on the argument that a vendor's
 * own colour "fights the tile and loses legibility at 16px". It reads well as
 * a rule and it is wrong about how people find things in a list: nobody
 * recognises Notion by its outline. They recognise Slack because Slack is four
 * colours, Stripe because Stripe is that purple, Postgres because Postgres is
 * that blue elephant. Strip the colour and a catalogue of eight services
 * becomes eight grey shapes you have to read the label to tell apart — which
 * is the label doing the icon's job.
 *
 * Slack was worse than grey: it was absent. The previous source removes any
 * mark whose owner asks to be removed, Slack is one of those, so the connector
 * people look for first had a hand-drawn speech bubble standing in for it.
 * `brandMarks.ts` is generated from `developer-icons` now, which carries it.
 *
 * NOTHING HERE IS REDRAWN OR RECOLOURED. Each mark is the vendor's own,
 * generated from a published set and used nominatively to say which service a
 * connector reaches. A freehand approximation of a trademark is both
 * worse-looking and a licensing question nobody wants to answer.
 *
 * WHAT KEEPS A GLYPH, AND WHY THAT IS NOT AN INCONSISTENCY
 *
 * Filesystem, browser and the two custom-MCP kinds. None of them is a service
 * and none of them has a brand to borrow, so a glyph says what the connector
 * DOES — a folder, a globe, a plug — which is the only true thing available.
 * Those stay in the shared language: 16x16, 1.5px stroke, round caps,
 * `currentColor`, so they take the tile's colour the way an icon should.
 */

type Props = SVGProps<SVGSVGElement> & { size?: number };

function Svg({ size = 16, children, ...rest }: Props): JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {children}
    </svg>
  );
}

/** Files: a folder with a fold. */
const Folder = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M1.8 4.2a1.4 1.4 0 0 1 1.4-1.4h2.5l1.4 1.7h5.7a1.4 1.4 0 0 1 1.4 1.4v6.3a1.4 1.4 0 0 1-1.4 1.4H3.2a1.4 1.4 0 0 1-1.4-1.4z" />
  </Svg>
);








/** Browser: a globe with a viewport around it. */
const Globe = (p: Props): JSX.Element => (
  <Svg {...p}>
    <circle cx="8" cy="8" r="6.1" />
    <path d="M2.1 8h11.8" />
    <path d="M8 1.9c1.6 1.7 2.5 3.8 2.5 6.1s-.9 4.4-2.5 6.1c-1.6-1.7-2.5-3.8-2.5-6.1S6.4 3.6 8 1.9z" />
  </Svg>
);

/** An HTTP MCP endpoint: a link. */
const Link = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M6.6 9.4a2.9 2.9 0 0 0 4.2 0l2-2a2.9 2.9 0 0 0-4.1-4.1l-1 1" />
    <path d="M9.4 6.6a2.9 2.9 0 0 0-4.2 0l-2 2a2.9 2.9 0 0 0 4.1 4.1l1-1" />
  </Svg>
);

/** A stdio MCP server: a terminal. This one really is a command line. */
const Terminal = (p: Props): JSX.Element => (
  <Svg {...p}>
    <rect x="1.7" y="2.8" width="12.6" height="10.4" rx="1.8" />
    <path d="m4.6 6.4 2.1 2-2.1 2" />
    <path d="M8.6 11h3" />
  </Svg>
);

/** A watch-only wallet: a wallet, not anybody's logo. */
const Wallet = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M2 4.6A1.6 1.6 0 0 1 3.6 3h7.9a1.1 1.1 0 0 1 1.1 1.1V5.4" />
    <rect x="2" y="4.6" width="12" height="8.4" rx="1.6" />
    <path d="M14 7.6h-2.6a1.2 1.2 0 0 0 0 2.4H14" />
  </Svg>
);

/** A video tool: a film frame. */
const Film = (p: Props): JSX.Element => (
  <Svg {...p}>
    <rect x="1.8" y="3" width="12.4" height="10" rx="1.6" />
    <path d="m6.6 5.9 3.4 2.1-3.4 2.1z" />
  </Svg>
);

/** An exchange account: a stack of coins (deliberately not a letter in a circle, which is Coinbase's mark). */
const Coin = (p: Props): JSX.Element => (
  <Svg {...p}>
    <ellipse cx="8" cy="4.3" rx="5" ry="1.9" />
    <path d="M3 4.3v3.7c0 1 2.2 1.9 5 1.9s5-.9 5-1.9V4.3" />
    <path d="M3 8v3.7c0 1 2.2 1.9 5 1.9s5-.9 5-1.9V8" />
  </Svg>
);

/** A marketplace: a shopping bag. */
const Bag = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M3 5.2h10l-.8 8.1H3.8z" />
    <path d="M5.8 5.2V4.4a2.2 2.2 0 0 1 4.4 0v.8" />
  </Svg>
);

/** A design app on this computer: a pen nib. */
const Pen = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M10.6 2.4 13.6 5.4 6 13H3v-3z" />
    <path d="m9 4 3 3" />
  </Svg>
);

/**
 * Kind to glyph, for the four kinds that are not a service.
 *
 * The vendor kinds are gone from this table — they have real marks now, and a
 * drawn stand-in kept beside a real logo is a stand-in somebody will
 * eventually ship by accident.
 *
 * An unknown kind gets the plug: a connector added by a future build of the
 * daemon, or one from a catalogue we do not ship, still renders as something
 * rather than as a hole in the grid.
 */
const BY_KIND: Record<string, (p: Props) => JSX.Element> = {
  filesystem: Folder,
  browser: Globe,
  'http-mcp': Link,
  'stdio-mcp': Terminal,
  /*
   * Services whose marks are in neither icon source. A glyph for what the
   * connector does, not a freehand copy of a trademark (see above).
   */
  metamask: Wallet,
  phantom: Wallet,
  'coinbase-wallet': Wallet,
  coinbase: Coin,
  ebay: Bag,
  heygen: Film,
  higgsfield: Film,
  'pen-dev': Pen,
};

export function ConnectorIcon({
  kind,
  size = 16,
  ...rest
}: Props & { kind: string }): JSX.Element {
  const mark = brandMark(kind);
  if (mark) {
    /*
     * Each path carries the vendor's own fill, and the ones without a fill
     * inherit — Vercel's triangle is a single unfilled path and is meant to
     * take the surrounding ink.
     *
     * `fill` on the <svg> is the fallback for those, and `stroke="none"`
     * matters: this component is used in places that set a stroke for the
     * glyphs above, and a stroked logo is a logo with a halo round it.
     */
    return (
      <svg
        width={size}
        height={size}
        viewBox={mark.viewBox}
        fill="currentColor"
        stroke="none"
        role="img"
        aria-label={`${kind} logo`}
        focusable="false"
        {...rest}
      >
        {mark.paths.map((p, i) => (
          <path
            key={i}
            d={p.d}
            {...(p.fill ? { fill: p.fill } : {})}
            {...(p.fillRule ? { fillRule: p.fillRule as 'evenodd' | 'nonzero' } : {})}
            {...(p.clipRule ? { clipRule: p.clipRule as 'evenodd' | 'nonzero' } : {})}
          />
        ))}
      </svg>
    );
  }
  const Glyph = BY_KIND[kind] ?? Plug;
  return <Glyph size={size} {...rest} />;
}

/**
 * The icon in its tile, as the catalogue and the drawer show it.
 *
 * THE TINT IS FOR GLYPHS, NOT FOR LOGOS.
 *
 * Every tile used to carry a hand-assigned hue, which was right when every
 * icon was a monochrome glyph: the colour was the only thing distinguishing
 * one row from the next. Now that the vendor marks arrive in the vendor's own
 * colours, a tinted panel behind them is two colour systems in one 32px
 * square — a green Slack tile with a four-colour Slack mark on it, fighting.
 *
 * So a branded kind gets a neutral tile and lets the mark supply the colour,
 * and a glyph kind keeps its hue, because a plug and a folder still need
 * telling apart at a glance.
 */
export function ConnectorTile({
  kind,
  size = 32,
}: {
  kind: string;
  size?: number;
}): JSX.Element {
  const branded = Boolean(brandMark(kind));
  return (
    <span
      className={`conn-tile${branded ? ' conn-tile--brand' : ''}`}
      style={{
        width: size,
        height: size,
        ...(branded ? {} : { ['--hue' as string]: `var(--bot-${tintFor(kind)})` }),
      }}
      aria-hidden="true"
    >
      <ConnectorIcon kind={kind} size={Math.round(size * 0.56)} />
    </span>
  );
}

/**
 * A stable tint per kind, for the kinds that still use a glyph.
 *
 * Hand-assigned rather than hashed, because hashing produced two adjacent
 * blues in the catalogue grid. Anything not listed falls back to the hash so a
 * new kind still gets a colour.
 */
const TINT: Record<string, number> = {
  filesystem: 3,
  browser: 8,
  'http-mcp': 4,
  'stdio-mcp': 1,
  metamask: 6,
  phantom: 9,
  'coinbase-wallet': 10,
  coinbase: 2,
  ebay: 3,
  heygen: 2,
  higgsfield: 5,
  'pen-dev': 7,
};

function tintFor(kind: string): number {
  const known = TINT[kind];
  if (known) return known;
  let h = 0x811c9dc5;
  for (let i = 0; i < kind.length; i += 1) {
    h ^= kind.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return ((h >>> 0) % 10) + 1;
}
