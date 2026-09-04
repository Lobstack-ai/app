import type { SVGProps } from 'react';

/**
 * The icon set, drawn by hand.
 *
 * A whole icon library for fourteen glyphs would be a hundred kilobytes and a
 * house style we did not choose. These are all 16x16, 1.5px stroke, round caps,
 * and they inherit `currentColor` so a chip or a button colours them for free.
 */

type Props = SVGProps<SVGSVGElement> & { size?: number };

function Svg({ size = 14, children, ...rest }: Props): JSX.Element {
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

export const ChevronRight = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M6 3.5 10.5 8 6 12.5" />
  </Svg>
);

export const ChevronDown = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M3.5 6 8 10.5 12.5 6" />
  </Svg>
);

export const ArrowUp = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M8 13V3.5M3.8 7.7 8 3.5l4.2 4.2" />
  </Svg>
);

export const Check = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M3 8.5 6.3 11.8 13 5" />
  </Svg>
);

export const Cross = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M4 4l8 8M12 4l-8 8" />
  </Svg>
);

export const Plus = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M8 3.5v9M3.5 8h9" />
  </Svg>
);

/** Approvals: a tray with something waiting in it. */
export const Inbox = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M2.5 9.5 4 3.5h8l1.5 6v3h-11z" />
    <path d="M2.5 9.5h3l.8 1.6h3.4l.8-1.6h3" />
  </Svg>
);

export const Clock = (p: Props): JSX.Element => (
  <Svg {...p}>
    <circle cx="8" cy="8" r="5.5" />
    <path d="M8 5v3.2l2 1.3" />
  </Svg>
);

/** Connectors: a plug. */
export const Plug = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M6 2v3M10 2v3" />
    <path d="M4 5.5h8v2a4 4 0 0 1-4 4 4 4 0 0 1-4-4z" />
    <path d="M8 11.5V14" />
  </Svg>
);

/** Spend: stacked coins. */
export const Coins = (p: Props): JSX.Element => (
  <Svg {...p}>
    <ellipse cx="8" cy="4.4" rx="5" ry="2.2" />
    <path d="M3 4.4v3.4c0 1.2 2.2 2.2 5 2.2s5-1 5-2.2V4.4" />
    <path d="M3 7.8v3.4c0 1.2 2.2 2.2 5 2.2s5-1 5-2.2V7.8" />
  </Svg>
);

export const Gear = (p: Props): JSX.Element => (
  <Svg {...p}>
    <circle cx="8" cy="8" r="2.1" />
    <path d="M8 1.8v1.6M8 12.6v1.6M14.2 8h-1.6M3.4 8H1.8M12.4 3.6l-1.1 1.1M4.7 11.3l-1.1 1.1M12.4 12.4l-1.1-1.1M4.7 4.7 3.6 3.6" />
  </Svg>
);

export const Hash = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M6.2 2.5 4.8 13.5M11.2 2.5 9.8 13.5M2.8 5.8h10.4M2.4 10.2h10.4" />
  </Svg>
);

export const Search = (p: Props): JSX.Element => (
  <Svg {...p}>
    <circle cx="7" cy="7" r="4.2" />
    <path d="m10.2 10.2 3.1 3.1" />
  </Svg>
);

export const Alert = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M8 2.6 14.2 13H1.8z" />
    <path d="M8 6.4v3.1M8 11.4v.1" />
  </Svg>
);

/** A tool step: a spanner. */
export const Wrench = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M10.4 2.2a3.6 3.6 0 0 0-3.1 5.4L2.6 12.3a1.3 1.3 0 0 0 1.9 1.9l4.7-4.7a3.6 3.6 0 0 0 4.5-4.8l-2 2-1.9-.5-.5-1.9z" />
  </Svg>
);

/** A thinking step. */
export const Spark = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M8 1.8 9.4 6l4.2 1.4L9.4 8.8 8 13l-1.4-4.2L2.4 7.4 6.6 6z" />
  </Svg>
);

/** A message step. */
export const Speech = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M13.5 9.2a1.8 1.8 0 0 1-1.8 1.8H6.2L3 13.4V4.4a1.8 1.8 0 0 1 1.8-1.8h6.9a1.8 1.8 0 0 1 1.8 1.8z" />
  </Svg>
);

export const Play = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M5.2 3.4 12 8l-6.8 4.6z" />
  </Svg>
);

export const Refresh = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M13.2 7A5.3 5.3 0 0 0 3.5 5.1" />
    <path d="M2.8 9a5.3 5.3 0 0 0 9.7 1.9" />
    <path d="M3.4 2.4v2.8h2.8M12.6 13.6v-2.8H9.8" />
  </Svg>
);

export const Pause = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M6 3.5v9M10 3.5v9" />
  </Svg>
);

/** Save as routine: an arrow curling into a clock face. */
export const Bookmark = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M4 2.6h8v10.8L8 10.6l-4 2.8z" />
  </Svg>
);

export const Bot = (p: Props): JSX.Element => (
  <Svg {...p}>
    <rect x="2.8" y="5" width="10.4" height="8" rx="2" />
    <path d="M8 2.2V5M5.8 8.4v.8M10.2 8.4v.8M6.2 11h3.6" />
  </Svg>
);

/** The phone navigation toggle. */
export const Menu = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M2.5 4h11M2.5 8h11M2.5 12h11" />
  </Svg>
);
