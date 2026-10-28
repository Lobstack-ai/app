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

/** Home: a house, because every app you have ever used draws it this way. */
export const Home = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M2.5 7.2 8 2.8l5.5 4.4" />
    <path d="M4 6v7h8V6" />
    <path d="M6.6 13V9.6h2.8V13" />
  </Svg>
);

/** The library: books on a shelf, one leaning. */
export const Library = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M3 2.8v10.4M5.8 2.8v10.4" />
    <path d="M8.6 3.6l2.9-.8 2.6 9.8-2.9.8z" />
    <path d="M2 13.2h12" />
  </Svg>
);

/** A branch: what a coding bot's conversation works on. */
export const Branch = (p: Props): JSX.Element => (
  <Svg {...p}>
    <circle cx="4.5" cy="3.5" r="1.5" />
    <circle cx="4.5" cy="12.5" r="1.5" />
    <circle cx="11.5" cy="5.5" r="1.5" />
    <path d="M4.5 5v6M11.5 7c0 2.5-2 3-5.4 4.4" />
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

/**
 * Triggers: a bolt.
 *
 * Deliberately not another clock. A routine and a trigger sit next to each other
 * in the rail and answer the same question differently -- on a schedule, or when
 * something happens -- so two timepieces would make the distinction invisible at
 * the 16px this is read at.
 */
export const Bolt = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M9 2 4.5 9h3l-.5 5L11.5 7h-3z" />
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

/** A table: a frame with a header row and a column rule. */
export const Grid = (p: Props): JSX.Element => (
  <Svg {...p}>
    <rect x="2.25" y="2.75" width="11.5" height="10.5" rx="1.75" />
    <path d="M2.25 6.25h11.5M2.25 9.75h11.5M6.25 6.25v7" />
  </Svg>
);

/** Runs: bars laid along a line of time, the way the timeline draws them. */
export const Timeline = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M2.5 4h5M5.5 8h7M3.5 12h4.5" />
  </Svg>
);

/**
 * Settings: a six-tooth cog. The rays-round-a-circle that was here read as a
 * sun (Brandon, 2026-10-03); six teeth, not eight, so the gaps still show at
 * the rail's 14px.
 */
export const Gear = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M6.21 3.33 6.67 1.74 9.33 1.74 9.79 3.33 11.15 4.11 12.76 3.72 14.09 6.02 12.94 7.22 12.94 8.78 14.09 9.98 12.76 12.28 11.15 11.89 9.79 12.67 9.33 14.26 6.67 14.26 6.21 12.67 4.85 11.89 3.24 12.28 1.91 9.98 3.06 8.78 3.06 7.22 1.91 6.02 3.24 3.72 4.85 4.11Z" />
    <circle cx="8" cy="8" r="2.1" />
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

/** A speech bubble: a message step, and Conversations in the thread's bar. */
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

/* A bot's browser (canvas/BrowserTab.tsx): its back and forward, and a glyph per kind of step. */

export const ArrowLeft = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M13 8H3.5M7.7 3.8 3.5 8l4.2 4.2" />
  </Svg>
);

export const ArrowRight = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M3 8h9.5M8.3 3.8 12.5 8l-4.2 4.2" />
  </Svg>
);

/** A click: the pointer. */
export const Cursor = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M3.6 2.8 12.4 7l-3.9 1.3-1.4 3.9z" />
    <path d="M8.6 8.4 12 11.8" />
  </Svg>
);

/** Typing: a caret between serifs. */
export const TextCursor = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M8 3v10M5.8 2.6c1.2 0 2.2.4 2.2 1.4 0-1 1-1.4 2.2-1.4M5.8 13.4c1.2 0 2.2-.4 2.2-1.4 0 1 1 1.4 2.2 1.4" />
  </Svg>
);

/** Opening a page: the globe. */
export const Globe = (p: Props): JSX.Element => (
  <Svg {...p}>
    <circle cx="8" cy="8" r="5.6" />
    <path d="M2.6 8h10.8M8 2.4c1.6 1.6 2.3 3.5 2.3 5.6S9.6 12 8 13.6M8 2.4C6.4 4 5.7 5.9 5.7 8s.7 4 2.3 5.6" />
  </Svg>
);

/** Looking without touching: reading, finding, a picture of the page. */
export const Eye = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M1.8 8S4.2 3.6 8 3.6 14.2 8 14.2 8 11.8 12.4 8 12.4 1.8 8 1.8 8z" />
    <circle cx="8" cy="8" r="1.9" />
  </Svg>
);

/** Hidden: a password shown as dots. */
export const EyeOff = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M6.3 4C6.8 3.8 7.4 3.6 8 3.6c3.8 0 6.2 4.4 6.2 4.4s-.7 1.3-2 2.5M4.1 5.2C2.6 6.4 1.8 8 1.8 8s2.4 4.4 6.2 4.4c1 0 1.9-.3 2.7-.7" />
    <path d="M2.5 2.5l11 11" />
  </Svg>
);

/** A saved login: kept locked, opened only on its own site. */
export const Lock = (p: Props): JSX.Element => (
  <Svg {...p}>
    <rect x="3.4" y="7" width="9.2" height="6.6" rx="1.6" />
    <path d="M5.4 7V5.4a2.6 2.6 0 0 1 5.2 0V7" />
  </Svg>
);

/** A saved key: an API key or token the agent uses by name. */
export const KeyIcon = (p: Props): JSX.Element => (
  <Svg {...p}>
    <circle cx="5.4" cy="10.6" r="2.6" />
    <path d="M7.3 8.7l5.9-5.9M11.2 4.8l1.6 1.6M9.6 6.4l1.3 1.3" />
  </Svg>
);

/** A saved payment card. */
export const CardIcon = (p: Props): JSX.Element => (
  <Svg {...p}>
    <rect x="2" y="3.8" width="12" height="8.4" rx="1.6" />
    <path d="M2 6.6h12M4.4 9.8h2.4" />
  </Svg>
);

/** A saved bank account. */
export const BankIcon = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M2.4 6.2L8 3l5.6 3.2M3 13h10M4.2 7.4v4M6.7 7.4v4M9.3 7.4v4M11.8 7.4v4" />
  </Svg>
);

/** The person's hand on the page: Take Over. */
export const Hand = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M5.4 8.2V3.6a1 1 0 0 1 2 0v3.8M7.4 7V2.8a1 1 0 0 1 2 0v4.4M9.4 7.2V3.8a1 1 0 0 1 2 0v5.6c0 2.4-1.6 4-3.8 4-1.5 0-2.4-.6-3.2-1.7L2.8 9.4a1 1 0 0 1 1.5-1.3l1.1 1.1" />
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

/** The rail toggle: a panel with its left column marked off. */
export const SidebarIcon = (p: Props): JSX.Element => (
  <Svg {...p}>
    <rect x="2.2" y="2.8" width="11.6" height="10.4" rx="2" />
    <path d="M6.2 2.8v10.4" />
  </Svg>
);

/**
 * The canvas: the window with its right-hand pane drawn in -- the sidebar
 * glyph's mirror, because the canvas is the sidebar's opposite number.
 */
export const CanvasIcon = (p: Props): JSX.Element => (
  <Svg {...p}>
    <rect x="2.2" y="2.8" width="11.6" height="10.4" rx="2" />
    <path d="M9.4 2.8v10.4M11.1 5.8h0.9M11.1 8h0.9" />
  </Svg>
);

/** An overflow menu: three dots, horizontal. */
export const More = (p: Props): JSX.Element => (
  <Svg {...p}>
    <circle cx="3.4" cy="8" r="1.1" fill="currentColor" stroke="none" />
    <circle cx="8" cy="8" r="1.1" fill="currentColor" stroke="none" />
    <circle cx="12.6" cy="8" r="1.1" fill="currentColor" stroke="none" />
  </Svg>
);

/** A drag handle: two columns of three dots, for a card that can be moved. */
export const Grip = (p: Props): JSX.Element => (
  <Svg {...p}>
    {[4, 8, 12].map((y) => (
      <g key={y}>
        <circle cx="6" cy={y} r="1" fill="currentColor" stroke="none" />
        <circle cx="10" cy={y} r="1" fill="currentColor" stroke="none" />
      </g>
    ))}
  </Svg>
);

/** A workflow: steps joined by a line, read top to bottom. */
export const Steps = (p: Props): JSX.Element => (
  <Svg {...p}>
    <circle cx="5" cy="3.5" r="1.6" />
    <circle cx="5" cy="12.5" r="1.6" />
    <path d="M5 5.1v5.8M8.5 3.5h5M8.5 12.5h5M8.5 8h3.5" />
  </Svg>
);

export const Pencil = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M11.2 2.6 13.4 4.8 5.6 12.6 2.6 13.4l.8-3z" />
  </Svg>
);

export const Trash = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M2.8 4.4h10.4M6.4 4.4V2.9h3.2v1.5M4.4 4.4l.6 8.2h6l.6-8.2" />
  </Svg>
);

/**
 * The working state.
 *
 * A ring with a gap, rotating. It replaces the icon inside a button that is
 * waiting on the daemon, so the button keeps its width and the label keeps
 * saying what is happening.
 */
export const Spinner = (p: Props): JSX.Element => (
  <Svg {...p} className={`spin${p.className ? ` ${p.className}` : ''}`}>
    <path d="M8 2.2a5.8 5.8 0 1 1-5.8 5.8" opacity="0.9" />
  </Svg>
);

/** Opens the thread an item came from. */
export const ArrowOut = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M6.2 3.2H3.4v9.4h9.4V9.8M9.2 2.8h4v4M13.2 2.8 7.6 8.4" />
  </Svg>
);

/** A thumb up: this was right. */
export const ThumbUp = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M5.4 7.2 7.8 2.6c.9 0 1.6.7 1.6 1.6v2.2h3a1.2 1.2 0 0 1 1.2 1.4l-.8 4.4a1.2 1.2 0 0 1-1.2 1H5.4M5.4 7.2v6M5.4 7.2H3.2v6h2.2" />
  </Svg>
);

/** A thumb down: this was not. */
export const ThumbDown = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M10.6 8.8 8.2 13.4c-.9 0-1.6-.7-1.6-1.6V9.6h-3a1.2 1.2 0 0 1-1.2-1.4l.8-4.4a1.2 1.2 0 0 1 1.2-1h6.2M10.6 8.8v-6M10.6 8.8h2.2v-6h-2.2" />
  </Svg>
);

/** Full screen: four corners pulled out. */
export const Expand = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M2.8 6V2.8H6M10 2.8h3.2V6M13.2 10v3.2H10M6 13.2H2.8V10" />
  </Svg>
);

/** Terminal: a window with a prompt and a cursor line. */
export const TerminalIcon = (p: Props): JSX.Element => (
  <Svg {...p}>
    <rect x="1.8" y="2.8" width="12.4" height="10.4" rx="2" />
    <path d="M4.6 6.4 6.8 8.4 4.6 10.4M8.4 10.6h3" />
  </Svg>
);

/** Copy: one sheet over another. */
export const CopyIcon = (p: Props): JSX.Element => (
  <Svg {...p}>
    <rect x="5.4" y="5.4" width="7.8" height="7.8" rx="1.2" />
    <path d="M10.6 5.4V3.6a.8.8 0 0 0-.8-.8H3.6a.8.8 0 0 0-.8.8v6.2a.8.8 0 0 0 .8.8h1.8" />
  </Svg>
);

/** Save a copy: an arrow down onto a line. */
export const Download = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M8 2.6v7.6M4.8 7 8 10.2 11.2 7M3 13.2h10" />
  </Svg>
);

/** Two versions side by side. */
export const Compare = (p: Props): JSX.Element => (
  <Svg {...p}>
    <rect x="2.6" y="2.6" width="4.6" height="10.8" rx="1" />
    <rect x="8.8" y="2.6" width="4.6" height="10.8" rx="1" />
  </Svg>
);

/** Skills. A page with lines on it: a skill is a file, and the icon says so. */
export const Page = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M4 2h6l4 4v8a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1Z" />
    <path d="M10 2v4h4" />
    <path d="M5.75 9h5.5M5.75 11.5h3.5" />
  </Svg>
);

/* ---- The canvas: a glyph per kind of tab, and the stage's tools. ---- */

/** A picture: a frame, a sun, a hill. */
export const ImageGlyph = (p: Props): JSX.Element => (
  <Svg {...p}>
    <rect x="2.25" y="2.75" width="11.5" height="10.5" rx="1.75" />
    <circle cx="5.9" cy="6.3" r="1.1" />
    <path d="m2.6 11.6 3.3-3.1 2.2 2 2.4-2.6 3 3.2" />
  </Svg>
);

/** Code: two angle brackets. */
export const CodeGlyph = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M5.6 4.4 2.2 8l3.4 3.6M10.4 4.4 13.8 8l-3.4 3.6" />
  </Svg>
);

/** A deck: a slide on a stand. */
export const SlidesGlyph = (p: Props): JSX.Element => (
  <Svg {...p}>
    <rect x="2" y="2.75" width="12" height="8" rx="1.5" />
    <path d="M8 10.75v2.5M5.5 13.25h5" />
  </Svg>
);

/** A web page: a window with its address bar. */
export const WebGlyph = (p: Props): JSX.Element => (
  <Svg {...p}>
    <rect x="2" y="2.75" width="12" height="10.5" rx="1.75" />
    <path d="M2 5.9h12" />
    <path d="M4.1 4.35h.01M5.7 4.35h.01" />
  </Svg>
);

/** An app: a window with a control in it. */
export const AppGlyph = (p: Props): JSX.Element => (
  <Svg {...p}>
    <rect x="2" y="2.75" width="12" height="10.5" rx="1.75" />
    <path d="M2 5.9h12M5 9.6h6" />
    <circle cx="8.6" cy="9.6" r="1" />
  </Svg>
);

/** A design: an artboard with its corner marks. */
export const Artboard = (p: Props): JSX.Element => (
  <Svg {...p}>
    <rect x="4.25" y="4.25" width="7.5" height="7.5" rx="0.75" />
    <path d="M4.25 1.75v1.5M11.75 1.75v1.5M4.25 12.75v1.5M11.75 12.75v1.5M1.75 4.25h1.5M1.75 11.75h1.5M12.75 4.25h1.5M12.75 11.75h1.5" />
  </Svg>
);

/** A run played back: a strip of film. */
export const Film = (p: Props): JSX.Element => (
  <Svg {...p}>
    <rect x="2.25" y="2.75" width="11.5" height="10.5" rx="1.5" />
    <path d="M5 2.75v10.5M11 2.75v10.5M2.25 6h2.75M2.25 10h2.75M11 6h2.75M11 10h2.75" />
  </Svg>
);

/** Point at one element: a crosshair. */
export const Crosshair = (p: Props): JSX.Element => (
  <Svg {...p}>
    <circle cx="8" cy="8" r="4.75" />
    <path d="M8 1.5v3M8 11.5v3M1.5 8h3M11.5 8h3" />
  </Svg>
);

/** A palette: the painter's board, three dabs on it. */
export const Swatches = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M8 2.2a5.8 5.8 0 1 0 0 11.6c.8 0 1.3-.5 1.3-1.2 0-.4-.2-.7-.4-1-.2-.3-.4-.6-.4-1 0-.7.6-1.2 1.3-1.2h1.6a2.8 2.8 0 0 0 2.8-2.8C14.2 4.3 11.4 2.2 8 2.2Z" />
    <circle cx="5.1" cy="7.4" r=".55" />
    <circle cx="6.9" cy="4.9" r=".55" />
    <circle cx="10" cy="5.2" r=".55" />
  </Svg>
);

/** Back to an earlier version: an arrow turning back on itself. */
export const Restore = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M3.2 6.4A5 5 0 1 1 3 9.4" />
    <path d="M2.6 3.2v3.4H6" />
  </Svg>
);

export const Minus = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M3.5 8h9" />
  </Svg>
);

export const ChevronLeft = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M10 3.5 5.5 8l4.5 4.5" />
  </Svg>
);

/**
 * A paperclip, for attaching a file.
 *
 * Drawn at this weight rather than borrowed, like the rest of this set — a
 * single glyph is not worth a dependency, and a borrowed one at a different
 * stroke width sits visibly wrong beside the send arrow it shares a box with.
 */
export const Paperclip = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M11.5 7.5 7 12a2.5 2.5 0 0 1-3.5-3.5l5-5a1.75 1.75 0 0 1 2.5 2.5l-5 5" />
  </Svg>
);

/* A capsule on a stand. The stand is what tells it from a pill at 14px. */
export const Mic = (p: Props): JSX.Element => (
  <Svg {...p}>
    <rect x="6" y="1.75" width="4" height="7.5" rx="2" />
    <path d="M3.5 7.5a4.5 4.5 0 0 0 9 0M8 12v2.25" />
  </Svg>
);

/**
 * GitHub's own mark, and the one glyph here nobody drew.
 *
 * Everything else in this file is a 1.5px stroke in our house style, on
 * purpose. A logo is the exception: a hand-drawn approximation of somebody
 * else's mark is worse than not showing it, because a wrong Octocat reads as
 * a counterfeit rather than as a stylistic choice. So this is the official
 * path (Octicons `mark-github`, MIT), filled rather than stroked, and it
 * inherits `currentColor` like the rest so a chip still colours it for free.
 *
 * Used to identify GitHub as a service, which is what a logo is for.
 */
export const GitHubMark = ({ size = 14, ...rest }: Props): JSX.Element => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 16 16"
    fill="currentColor"
    stroke="none"
    aria-hidden="true"
    focusable="false"
    {...rest}
  >
    <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.012 8.012 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
  </svg>
);


export const Folder = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h2.4l1.5 1.5h5.1A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z" />
  </Svg>
);

export const LinkIcon = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M6.6 9.4a2.6 2.6 0 0 0 3.7 0l2.3-2.3a2.6 2.6 0 0 0-3.7-3.7l-.9.9" />
    <path d="M9.4 6.6a2.6 2.6 0 0 0-3.7 0L3.4 8.9a2.6 2.6 0 0 0 3.7 3.7l.9-.9" />
  </Svg>
);

/* Settings' parts (views/settings): the ones the set did not have yet. */

/** A screen on a stand: this computer. */
export const Monitor = (p: Props): JSX.Element => (
  <Svg {...p}>
    <rect x="1.8" y="2.6" width="12.4" height="8.4" rx="1.6" />
    <path d="M6 13.6h4M8 11v2.6" />
  </Svg>
);

/** A shield: what agents may do. */
export const Shield = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M8 1.8 13 3.6v4c0 3.1-2.1 5.4-5 6.6-2.9-1.2-5-3.5-5-6.6v-4z" />
  </Svg>
);

/** Two people: shared with others. */
export const People = (p: Props): JSX.Element => (
  <Svg {...p}>
    <circle cx="6" cy="5.6" r="2.3" />
    <path d="M1.8 13.4c.4-2.3 2.1-3.7 4.2-3.7s3.8 1.4 4.2 3.7" />
    <path d="M10.4 3.5a2.3 2.3 0 0 1 0 4.3M11.6 9.9c1.4.4 2.4 1.6 2.6 3.5" />
  </Svg>
);

/** A notebook: what agents remember. */
export const Notebook = (p: Props): JSX.Element => (
  <Svg {...p}>
    <rect x="3.2" y="1.8" width="9.6" height="12.4" rx="1.6" />
    <path d="M6 1.8v12.4M8.4 5h2.2M8.4 7.6h2.2" />
  </Svg>
);

/** An arrow into a tray: get the next version. */
export const UpdateIcon = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M8 2.4v7.2M5 6.8 8 9.8l3-3" />
    <path d="M2.6 10.6v1.4A1.6 1.6 0 0 0 4.2 13.6h7.6a1.6 1.6 0 0 0 1.6-1.6v-1.4" />
  </Svg>
);

/** A gauge: what has been used. */
export const Gauge = (p: Props): JSX.Element => (
  <Svg {...p}>
    <path d="M2.4 11.6a5.8 5.8 0 1 1 11.2 0" />
    <path d="M8 9.6 10.6 6" />
    <circle cx="8" cy="9.8" r=".6" />
  </Svg>
);

/** A phone: a paired device. */
export const PhoneIcon = (p: Props): JSX.Element => (
  <Svg {...p}>
    <rect x="4.4" y="1.6" width="7.2" height="12.8" rx="1.6" />
    <path d="M7.2 12h1.6" />
  </Svg>
);
