import type { SVGProps } from 'react';
import { Plug } from './Icon.js';
import { brandMark } from './brandMarks.js';

/**
 * Real vendor marks where we have the right to one, drawn glyphs everywhere else.
 *
 * This file used to argue against vendor logos entirely, on two grounds. Both
 * were right, and both turned out to be answerable rather than fatal:
 *
 *   1. "A trademark is not ours to redraw." Correct -- so nothing here is
 *      redrawn. `brandMarks.ts` is generated from each vendor's own published
 *      mark, used nominatively to say which service a connector reaches.
 *   2. "A row of real logos would look pasted in -- flat colour, several house
 *      styles, several optical weights." Also correct of logos as shipped.
 *      Every mark here is a single monochrome path on a 24x24 grid, rendered
 *      at the same size as the glyphs and inheriting the tile's colour, so the
 *      grid stays one icon system rather than a directory screenshot.
 *
 * The exception proves the rule: **Slack keeps its glyph**, because Slack asked
 * to be removed from the upstream mark set. A vendor that has actively objected
 * to redistribution is the one whose mark we do not ship, whatever it would
 * look like. Filesystem, browser and the two custom-MCP kinds keep glyphs for
 * the simpler reason that they have no brand to borrow.
 *
 * A glyph, where one is used, says what the connector *does* -- a folder, a
 * cylinder, a card -- in the shared language: 16x16, 1.5px stroke, round caps,
 * `currentColor`.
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

/** GitHub: a branch. Not the mark -- the thing the connector is for. */
const Branch = (p: Props): JSX.Element => (
  <Svg {...p}>
    <circle cx="4.4" cy="3.6" r="1.7" />
    <circle cx="4.4" cy="12.4" r="1.7" />
    <circle cx="11.6" cy="5.4" r="1.7" />
    <path d="M4.4 5.3v5.4" />
    <path d="M11.6 7.1c0 2.4-1.9 3.4-4 3.7" />
  </Svg>
);

/** Postgres: a database cylinder. */
const Database = (p: Props): JSX.Element => (
  <Svg {...p}>
    <ellipse cx="8" cy="3.9" rx="5.2" ry="2.1" />
    <path d="M2.8 3.9v8.2c0 1.2 2.3 2.1 5.2 2.1s5.2-.9 5.2-2.1V3.9" />
    <path d="M2.8 8c0 1.2 2.3 2.1 5.2 2.1s5.2-.9 5.2-2.1" />
  </Svg>
);

/** Slack: a thread -- a conversation with a reply hanging off it. */
const Thread = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M2.2 3.6a1.4 1.4 0 0 1 1.4-1.4h6.4a1.4 1.4 0 0 1 1.4 1.4v3.2a1.4 1.4 0 0 1-1.4 1.4H5.4L2.2 10.6z" />
    <path d="M8.2 10.6h4.2a1.4 1.4 0 0 1 1.4 1.4v2.2l-2-1.2H9.6" />
  </Svg>
);

/** Google Workspace: a document with lines and an envelope corner. */
const Docs = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M3.4 2.4h5.4l3.8 3.8v7.4a1 1 0 0 1-1 1H3.4a1 1 0 0 1-1-1V3.4a1 1 0 0 1 1-1z" />
    <path d="M8.6 2.5v3.6h3.7" />
    <path d="M5.2 9.4h5.4M5.2 11.7h3.4" />
  </Svg>
);

/** Linear: issues in a stack, one of them ticked. */
const Tracker = (p: Props): JSX.Element => (
  <Svg {...p}>
    <rect x="2.2" y="2.6" width="11.6" height="10.8" rx="2" />
    <path d="M5 6.4h6M5 9.6h3.4" />
    <path d="m9.6 9.7 1.1 1.1 2-2.1" />
  </Svg>
);

/** Notion: a page with a nested page inside it. */
const Pages = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M5.4 1.9h4.2l3.4 3.4v7.3a1.4 1.4 0 0 1-1.4 1.4H5.4A1.4 1.4 0 0 1 4 12.6V3.3a1.4 1.4 0 0 1 1.4-1.4z" />
    <path d="M9.4 2v3.4h3.5" />
    <path d="M1.6 5v7.4a2.2 2.2 0 0 0 2.2 2.2h5.6" opacity="0.55" />
  </Svg>
);

/** Stripe: a card with a stripe across it. */
const Card = (p: Props): JSX.Element => (
  <Svg {...p}>
    <rect x="1.6" y="3.4" width="12.8" height="9.2" rx="1.8" />
    <path d="M1.6 6.6h12.8" />
    <path d="M4.2 10h2.6" />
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

/**
 * Kind to glyph.
 *
 * An unknown kind gets the plug: a connector added by a future build of the
 * daemon, or one from a catalogue we do not ship, still renders as something
 * rather than as a hole in the grid.
 */
const BY_KIND: Record<string, (p: Props) => JSX.Element> = {
  filesystem: Folder,
  github: Branch,
  postgres: Database,
  slack: Thread,
  google: Docs,
  linear: Tracker,
  notion: Pages,
  stripe: Card,
  browser: Globe,
  'http-mcp': Link,
  'stdio-mcp': Terminal,
};

export function ConnectorIcon({
  kind,
  size = 16,
  ...rest
}: Props & { kind: string }): JSX.Element {
  const mark = brandMark(kind);
  if (mark) {
    // `fill="currentColor"` and not the brand hex: inside a tinted tile the
    // vendor's own colour fights the tile and loses legibility at 16px. The
    // shape is what does the recognising; the tile supplies the colour, the
    // same way it does for a glyph.
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="currentColor"
        role="img"
        aria-label={mark.title}
        focusable="false"
        {...rest}
      >
        <path d={mark.path} />
      </svg>
    );
  }
  const Glyph = BY_KIND[kind] ?? Plug;
  return <Glyph size={size} {...rest} />;
}

/**
 * The tinted tile a connector wears in the catalogue and in lists.
 *
 * The hue is picked from the same ten-colour palette the bots use, keyed by
 * the connector kind rather than by an id -- so Postgres is the same colour in
 * the catalogue, in the installed list and in a bot's connector checklist, and
 * it is that colour in every workspace.
 */
export function ConnectorTile({
  kind,
  size = 32,
}: {
  kind: string;
  size?: number;
}): JSX.Element {
  return (
    <span
      className="conn-tile"
      style={{
        width: size,
        height: size,
        ['--hue' as string]: `var(--bot-${tintFor(kind)})`,
      }}
      aria-hidden="true"
    >
      <ConnectorIcon kind={kind} size={Math.round(size * 0.52)} />
    </span>
  );
}

/**
 * A stable tint per kind.
 *
 * Hand-assigned rather than hashed, because these are the eleven kinds we
 * ship and hashing produced two adjacent blues in the catalogue grid. Anything
 * not listed falls back to the hash so a new kind still gets a colour.
 */
const TINT: Record<string, number> = {
  filesystem: 3,
  github: 2,
  postgres: 6,
  slack: 7,
  google: 10,
  linear: 5,
  notion: 1,
  stripe: 9,
  browser: 8,
  'http-mcp': 4,
  'stdio-mcp': 1,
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
