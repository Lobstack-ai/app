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

/** A video tool: a film frame. */
const Film = (p: Props): JSX.Element => (
  <Svg {...p}>
    <rect x="1.8" y="3" width="12.4" height="10" rx="1.6" />
    <path d="m6.6 5.9 3.4 2.1-3.4 2.1z" />
  </Svg>
);

/** A design app on this computer: a pen nib. */
const Pen = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M10.6 2.4 13.6 5.4 6 13H3v-3z" />
    <path d="m9 4 3 3" />
  </Svg>
);

/** A bank: Mercury. */
const Bank = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M2.2 6.2 8 2.6l5.8 3.6z" />
    <path d="M4.3 8v3.8M8 8v3.8M11.7 8v3.8" />
    <path d="M2.4 13.6h11.2" />
  </Svg>
);

/** A company card: Ramp. */
const Card = (p: Props): JSX.Element => (
  <Svg {...p}>
    <rect x="1.8" y="3.6" width="12.4" height="8.8" rx="1.6" />
    <path d="M1.8 6.6h12.4" />
    <path d="M4.4 10h2.6" />
  </Svg>
);

/** Onchain data: a block. Moralis, Helius, the x402 Bazaar. */
const Cube = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M8 1.9 13.4 5v6L8 14.1 2.6 11V5z" />
    <path d="M2.6 5 8 8.1 13.4 5" />
    <path d="M8 8.1v6" />
  </Svg>
);

/** Finding people and their details: Clay, Hunter, Lusha, ZoomInfo. */
const PersonSearch = (p: Props): JSX.Element => (
  <Svg {...p}>
    <circle cx="6.4" cy="5" r="2.4" />
    <path d="M1.9 13.4c.4-2.6 2.2-4 4.5-4 1.3 0 2.4.4 3.2 1.2" />
    <circle cx="11.7" cy="11" r="1.9" />
    <path d="m13.1 12.4 1.2 1.2" />
  </Svg>
);

/** A CRM's record of a person: Attio. */
const ContactCard = (p: Props): JSX.Element => (
  <Svg {...p}>
    <rect x="1.8" y="3" width="12.4" height="10" rx="1.6" />
    <circle cx="6" cy="7.1" r="1.5" />
    <path d="M3.9 11c.4-1.1 1.2-1.6 2.1-1.6s1.7.5 2.1 1.6" />
    <path d="M9.8 6.8h2.6M9.8 9.2h2.6" />
  </Svg>
);

/** Businesses on a map: Scrap.io. */
const MapPin = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M8 14.2s4.6-4.3 4.6-7.8a4.6 4.6 0 1 0-9.2 0c0 3.5 4.6 7.8 4.6 7.8z" />
    <circle cx="8" cy="6.4" r="1.6" />
  </Svg>
);

/** An account climbing: a rising line and its arrow. ClimbX. */
const Climb = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M2 12.6 6.2 8.4l2.6 2.4 5-5.2" />
    <path d="M10.4 5.6h3.4V9" />
  </Svg>
);

/** An envelope: a newsletter or a mailing tool. beehiiv, Customer.io. */
const Envelope = (p: Props): JSX.Element => (
  <Svg {...p}>
    <rect x="1.8" y="3.4" width="12.4" height="9.2" rx="1.6" />
    <path d="m2.2 4.2 5.8 4.4 5.8-4.4" />
  </Svg>
);

/** A speech bubble with sound: recorded calls. Fireflies, Gong, Salesloft. */
const Call = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M2 3.6h12v7.2H7.4L4.4 13.4v-2.6H2z" />
    <path d="M5.4 6.4v1.8M8 5.6v3.4M10.6 6.4v1.8" />
  </Svg>
);

/** A link between pages: backlinks. Ahrefs. */
const Backlink = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M6.8 9.2a2.6 2.6 0 0 0 3.7 0l2-2a2.6 2.6 0 0 0-3.7-3.7l-.7.7" />
    <path d="M9.2 6.8a2.6 2.6 0 0 0-3.7 0l-2 2a2.6 2.6 0 0 0 3.7 3.7l.7-.7" />
  </Svg>
);

/** Scraping the web: a web. Apify. */
const Web = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M8 1.8v12.4M2.6 4.9l10.8 6.2M2.6 11.1l10.8-6.2" />
    <path d="M8 4.6 10.9 6.3v3.4L8 11.4 5.1 9.7V6.3z" />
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
   * A glyph for what the connector does, not a freehand copy of a trademark
   * (see above). Kinds with a mark in brandMarks.ts draw that instead; these
   * stay as the fallback, and are all that pen.dev, ZoomInfo, Scrap.io, ClimbX and the fifth batch's
   * unbranded seven (Typefully, beehiiv, Customer.io, Ahrefs, Fireflies, Gong, Salesloft) have.
   */
  heygen: Film,
  higgsfield: Film,
  'pen-dev': Pen,
  mercury: Bank,
  ramp: Card,
  moralis: Cube,
  helius: Cube,
  'x402-bazaar': Cube,
  clay: PersonSearch,
  hunter: PersonSearch,
  lusha: PersonSearch,
  zoominfo: PersonSearch,
  attio: ContactCard,
  scrapio: MapPin,
  apify: Web,
  climbx: Climb,
  typefully: Pen,
  beehiiv: Envelope,
  'customer-io': Envelope,
  ahrefs: Backlink,
  fireflies: Call,
  gong: Call,
  salesloft: Call,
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
  heygen: 2,
  higgsfield: 5,
  'pen-dev': 7,
  mercury: 4,
  ramp: 9,
  moralis: 6,
  helius: 10,
  'x402-bazaar': 3,
  clay: 1,
  hunter: 8,
  lusha: 2,
  zoominfo: 5,
  attio: 7,
  scrapio: 9,
  apify: 6,
  climbx: 4,
  typefully: 2,
  beehiiv: 8,
  'customer-io': 6,
  ahrefs: 10,
  fireflies: 5,
  gong: 7,
  salesloft: 3,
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
