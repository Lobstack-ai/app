import type { ReactNode, SVGProps } from 'react';
import type { Icon as PhosphorIcon, IconProps } from '@phosphor-icons/react';
import { IconContext } from '@phosphor-icons/react/dist/lib/context';
import { AppWindow } from '@phosphor-icons/react/dist/csr/AppWindow';
import { ArrowCounterClockwise } from '@phosphor-icons/react/dist/csr/ArrowCounterClockwise';
import { ArrowLeft as PhArrowLeft } from '@phosphor-icons/react/dist/csr/ArrowLeft';
import { ArrowRight as PhArrowRight } from '@phosphor-icons/react/dist/csr/ArrowRight';
import { ArrowSquareOut } from '@phosphor-icons/react/dist/csr/ArrowSquareOut';
import { ArrowUp as PhArrowUp } from '@phosphor-icons/react/dist/csr/ArrowUp';
import { ArrowsClockwise } from '@phosphor-icons/react/dist/csr/ArrowsClockwise';
import { Bank } from '@phosphor-icons/react/dist/csr/Bank';
import { BookmarkSimple } from '@phosphor-icons/react/dist/csr/BookmarkSimple';
import { Books } from '@phosphor-icons/react/dist/csr/Books';
import { BoundingBox } from '@phosphor-icons/react/dist/csr/BoundingBox';
import { Browser } from '@phosphor-icons/react/dist/csr/Browser';
import { CaretDown } from '@phosphor-icons/react/dist/csr/CaretDown';
import { CaretLeft } from '@phosphor-icons/react/dist/csr/CaretLeft';
import { CaretRight } from '@phosphor-icons/react/dist/csr/CaretRight';
import { ChartBarHorizontal } from '@phosphor-icons/react/dist/csr/ChartBarHorizontal';
import { Chat } from '@phosphor-icons/react/dist/csr/Chat';
import { Check as PhCheck } from '@phosphor-icons/react/dist/csr/Check';
import { CircleNotch } from '@phosphor-icons/react/dist/csr/CircleNotch';
import { Clock as PhClock } from '@phosphor-icons/react/dist/csr/Clock';
import { Code } from '@phosphor-icons/react/dist/csr/Code';
import { Columns } from '@phosphor-icons/react/dist/csr/Columns';
import { Copy } from '@phosphor-icons/react/dist/csr/Copy';
import { CornersOut } from '@phosphor-icons/react/dist/csr/CornersOut';
import { CreditCard } from '@phosphor-icons/react/dist/csr/CreditCard';
import { Crosshair as PhCrosshair } from '@phosphor-icons/react/dist/csr/Crosshair';
import { CurrencyCircleDollar } from '@phosphor-icons/react/dist/csr/CurrencyCircleDollar';
import { Cursor as PhCursor } from '@phosphor-icons/react/dist/csr/Cursor';
import { CursorText } from '@phosphor-icons/react/dist/csr/CursorText';
import { DeviceMobile } from '@phosphor-icons/react/dist/csr/DeviceMobile';
import { DotsSixVertical } from '@phosphor-icons/react/dist/csr/DotsSixVertical';
import { DotsThree } from '@phosphor-icons/react/dist/csr/DotsThree';
import { DownloadSimple } from '@phosphor-icons/react/dist/csr/DownloadSimple';
import { Eye as PhEye } from '@phosphor-icons/react/dist/csr/Eye';
import { EyeSlash } from '@phosphor-icons/react/dist/csr/EyeSlash';
import { FilePdf } from '@phosphor-icons/react/dist/csr/FilePdf';
import { FileText } from '@phosphor-icons/react/dist/csr/FileText';
import { FilmStrip } from '@phosphor-icons/react/dist/csr/FilmStrip';
import { Folder as PhFolder } from '@phosphor-icons/react/dist/csr/Folder';
import { Gauge as PhGauge } from '@phosphor-icons/react/dist/csr/Gauge';
import { GearSix } from '@phosphor-icons/react/dist/csr/GearSix';
import { GitBranch } from '@phosphor-icons/react/dist/csr/GitBranch';
import { Globe as PhGlobe } from '@phosphor-icons/react/dist/csr/Globe';
import { Hand as PhHand } from '@phosphor-icons/react/dist/csr/Hand';
import { Hash as PhHash } from '@phosphor-icons/react/dist/csr/Hash';
import { House } from '@phosphor-icons/react/dist/csr/House';
import { Image } from '@phosphor-icons/react/dist/csr/Image';
import { Key } from '@phosphor-icons/react/dist/csr/Key';
import { Lightning } from '@phosphor-icons/react/dist/csr/Lightning';
import { Link } from '@phosphor-icons/react/dist/csr/Link';
import { List } from '@phosphor-icons/react/dist/csr/List';
import { LockSimple } from '@phosphor-icons/react/dist/csr/LockSimple';
import { MagnifyingGlass } from '@phosphor-icons/react/dist/csr/MagnifyingGlass';
import { Microphone } from '@phosphor-icons/react/dist/csr/Microphone';
import { Minus as PhMinus } from '@phosphor-icons/react/dist/csr/Minus';
import { Monitor as PhMonitor } from '@phosphor-icons/react/dist/csr/Monitor';
import { Notebook as PhNotebook } from '@phosphor-icons/react/dist/csr/Notebook';
import { Palette } from '@phosphor-icons/react/dist/csr/Palette';
import { Paperclip as PhPaperclip } from '@phosphor-icons/react/dist/csr/Paperclip';
import { Pause as PhPause } from '@phosphor-icons/react/dist/csr/Pause';
import { PencilSimple } from '@phosphor-icons/react/dist/csr/PencilSimple';
import { Play as PhPlay } from '@phosphor-icons/react/dist/csr/Play';
import { Plug as PhPlug } from '@phosphor-icons/react/dist/csr/Plug';
import { Plus as PhPlus } from '@phosphor-icons/react/dist/csr/Plus';
import { Presentation } from '@phosphor-icons/react/dist/csr/Presentation';
import { Robot } from '@phosphor-icons/react/dist/csr/Robot';
import { ShieldCheck } from '@phosphor-icons/react/dist/csr/ShieldCheck';
import { SidebarSimple } from '@phosphor-icons/react/dist/csr/SidebarSimple';
import { Sparkle } from '@phosphor-icons/react/dist/csr/Sparkle';
import { Table } from '@phosphor-icons/react/dist/csr/Table';
import { TerminalWindow } from '@phosphor-icons/react/dist/csr/TerminalWindow';
import { ThumbsDown } from '@phosphor-icons/react/dist/csr/ThumbsDown';
import { ThumbsUp } from '@phosphor-icons/react/dist/csr/ThumbsUp';
import { Tray } from '@phosphor-icons/react/dist/csr/Tray';
import { TrayArrowDown } from '@phosphor-icons/react/dist/csr/TrayArrowDown';
import { Trash as PhTrash } from '@phosphor-icons/react/dist/csr/Trash';
import { TreeStructure } from '@phosphor-icons/react/dist/csr/TreeStructure';
import { TreeView } from '@phosphor-icons/react/dist/csr/TreeView';
import { User } from '@phosphor-icons/react/dist/csr/User';
import { Users } from '@phosphor-icons/react/dist/csr/Users';
import { Warning } from '@phosphor-icons/react/dist/csr/Warning';
import { Wrench as PhWrench } from '@phosphor-icons/react/dist/csr/Wrench';
import { X } from '@phosphor-icons/react/dist/csr/X';

/**
 * The icon set: Phosphor (MIT, phosphoricons.com), one import per glyph so the
 * bundle carries only the ones named here.
 *
 * Every export keeps the name and the props it had when these were drawn by
 * hand -- `size` (14 by default), `className`, `style`, any `aria-*` -- so a
 * call site never needs to know which set is underneath. They inherit
 * `currentColor`, so a chip or a button colours them for free, and they are
 * hidden from assistive tech unless a caller says otherwise.
 *
 * Weight: regular everywhere. The selected item in the rail, Settings' tabs and
 * the phone's tab bar draws filled -- wrap it in `FilledIcons` rather than
 * threading a prop through.
 *
 * Brand marks are not icons and do not live here: LobstackMark,
 * RuntimeMark / lib/runtimeMarks.ts and ConnectorIcon draw each company's own.
 * GitHubMark below is the one exception, kept as GitHub's official path.
 */

type Props = Omit<SVGProps<SVGSVGElement>, 'ref'> & { size?: number };

function glyph(Ph: PhosphorIcon, fixed?: IconProps): (p: Props) => JSX.Element {
  return ({ size = 14, ...rest }: Props): JSX.Element => (
    <Ph size={size} aria-hidden="true" focusable="false" {...fixed} {...(rest as IconProps)} />
  );
}

const FILL: IconProps = { weight: 'fill' };
const REGULAR: IconProps = { weight: 'regular' };

/** Draws every icon inside it filled while `on`: the selected item of a rail or a tab bar. */
export function FilledIcons({ on, children }: { on: boolean; children: ReactNode }): JSX.Element {
  return <IconContext.Provider value={on ? FILL : REGULAR}>{children}</IconContext.Provider>;
}

export const ChevronRight = glyph(CaretRight);
export const ChevronDown = glyph(CaretDown);
export const ChevronLeft = glyph(CaretLeft);
export const ArrowUp = glyph(PhArrowUp);
export const ArrowLeft = glyph(PhArrowLeft);
export const ArrowRight = glyph(PhArrowRight);
export const Check = glyph(PhCheck);
export const Cross = glyph(X);
export const Plus = glyph(PhPlus);
export const Minus = glyph(PhMinus);

/* The rail's places. */
export const Home = glyph(House);
export const Library = glyph(Books);
/** Approvals: a tray with something waiting in it. */
export const Inbox = glyph(Tray);
export const Bot = glyph(Robot);
export const People = glyph(Users);
/** Triggers and Automate: a bolt, deliberately not another clock beside routines. */
export const Bolt = glyph(Lightning);
/** Spend. */
export const Coins = glyph(CurrencyCircleDollar);
/** Connectors and Apps. */
export const Plug = glyph(PhPlug);
/** Settings: a six-tooth cog (the rays-round-a-circle read as a sun, Brandon 2026-10-03). */
export const Gear = glyph(GearSix);

export const Branch = glyph(GitBranch);
export const Clock = glyph(PhClock);
/** A table. */
export const Grid = glyph(Table);
/** Runs: bars laid along a line of time. */
export const Timeline = glyph(ChartBarHorizontal);
export const Hash = glyph(PhHash);
export const Search = glyph(MagnifyingGlass);
export const Alert = glyph(Warning);
/** A tool step. */
export const Wrench = glyph(PhWrench);
/** A thinking step. */
export const Spark = glyph(Sparkle);
/** A message step, and Conversations in the thread's bar. */
export const Speech = glyph(Chat);
export const Play = glyph(PhPlay);
export const Pause = glyph(PhPause);
export const Refresh = glyph(ArrowsClockwise);

/* A bot's browser (canvas/BrowserTab.tsx): a glyph per kind of step. */
export const Cursor = glyph(PhCursor);
export const TextCursor = glyph(CursorText);
export const Globe = glyph(PhGlobe);
export const Eye = glyph(PhEye);
export const EyeOff = glyph(EyeSlash);
/** The person's hand on the page: Take Over. */
export const Hand = glyph(PhHand);

/* The vault. */
export const Lock = glyph(LockSimple);
export const KeyIcon = glyph(Key);
export const CardIcon = glyph(CreditCard);
export const BankIcon = glyph(Bank);

export const Bookmark = glyph(BookmarkSimple);
/** The phone navigation toggle. */
export const Menu = glyph(List);
/** The rail toggle: a panel with its left column marked off. */
export const SidebarIcon = glyph(SidebarSimple);
/** The canvas: the sidebar glyph's mirror, because the canvas is the sidebar's opposite number. */
export const CanvasIcon = glyph(SidebarSimple, { mirrored: true });
/** An overflow menu. */
export const More = glyph(DotsThree);
/** A drag handle, for a card that can be moved. */
export const Grip = glyph(DotsSixVertical);
/** A workflow: steps joined by a line, read top to bottom. */
export const Steps = glyph(TreeView);
export const Pencil = glyph(PencilSimple);
export const Trash = glyph(PhTrash);

/**
 * The working state: a ring with a gap, rotating. It replaces the icon inside a
 * button that is waiting on the daemon, so the button keeps its width.
 */
export const Spinner = (p: Props): JSX.Element => (
  <CircleNotch
    size={p.size ?? 14}
    aria-hidden="true"
    focusable="false"
    {...(p as IconProps)}
    className={`spin${p.className ? ` ${p.className}` : ''}`}
  />
);

/** Opens the thread an item came from. */
export const ArrowOut = glyph(ArrowSquareOut);
export const ThumbUp = glyph(ThumbsUp);
export const ThumbDown = glyph(ThumbsDown);
/** Full screen. */
export const Expand = glyph(CornersOut);
export const TerminalIcon = glyph(TerminalWindow);
export const CopyIcon = glyph(Copy);
export const Download = glyph(DownloadSimple);
/** Two versions side by side. */
export const Compare = glyph(Columns);
/** Skills: a page with lines on it, because a skill is a file. */
export const Page = glyph(FileText);

/* The canvas: a glyph per kind of tab, and the stage's tools. */
export const ImageGlyph = glyph(Image);
export const CodeGlyph = glyph(Code);
export const SlidesGlyph = glyph(Presentation);
export const WebGlyph = glyph(Browser);
export const AppGlyph = glyph(AppWindow);
/** A design: an artboard with its corner marks. */
export const Artboard = glyph(BoundingBox);
/** A run played back. */
export const Film = glyph(FilmStrip);
/** Point at one element. */
export const Crosshair = glyph(PhCrosshair);
export const Swatches = glyph(Palette);
/** Back to an earlier version. */
export const Restore = glyph(ArrowCounterClockwise);
/** A diagram file in the library. */
export const DiagramIcon = glyph(TreeStructure);
/** A PDF in the library. */
export const PdfIcon = glyph(FilePdf);

/* The composer. */
export const Paperclip = glyph(PhPaperclip);
export const Mic = glyph(Microphone);

/**
 * GitHub's own mark: a logo, not an icon, so it stays the official path
 * (Octicons `mark-github`, MIT), filled, inheriting `currentColor`. A
 * redrawn or borrowed Octocat reads as a counterfeit.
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

export const Folder = glyph(PhFolder);
export const LinkIcon = glyph(Link);

/* Settings' parts (views/settings). */
/** This computer. */
export const Monitor = glyph(PhMonitor);
/** What agents may do. */
export const Shield = glyph(ShieldCheck);
/** What agents remember. */
export const Notebook = glyph(PhNotebook);
/** Get the next version. */
export const UpdateIcon = glyph(TrayArrowDown);
/** What has been used. */
export const Gauge = glyph(PhGauge);
/** A paired device. */
export const PhoneIcon = glyph(DeviceMobile);
/** Signed out: a plain person, in the account avatar before anyone logs in. */
export const Person = glyph(User);
