/**
 * Fixture answers for the canvas update's browser part. Return undefined for a
 * method this part does not answer; the fixture client falls through to its
 * own switch.
 *
 * WHAT IS HERE. Ledger, in "Tuesday payout reconciliation", has two new runs:
 * one finished, that pulled the payouts from a payments dashboard in its
 * browser and kept a picture after each step (Replay the Browser), and one
 * still going, in a bank portal (Watch the Browser). Watching it shows the
 * steps drawn on the page; a few steps in, the bank asks for a one-time code
 * and Ledger asks the person for help. Take Over, type six digits into the
 * page, press Verify and Hand Back, and Ledger carries on.
 *
 *   ?help=1      the request is already waiting when the app starts
 *   ?help=later  it arrives as an event three seconds after the app starts
 *   ?help=check  a human check instead: the bank shows "Verify you are
 *                human" and the card offers Take Over, Continue, and a
 *                window for a site that will not let a person through here
 *
 * The browser has no window on the computer unless the person opens one
 * ("Open in a Window"); here that only flips what the canvas says.
 *
 * The pages are drawn here, on a canvas, as JPEGs: two fictional sites, so no
 * real company's screens appear in a screenshot. The run's pictures are put
 * in the attachment cache under made-up hashes (primeAttachmentBytes), the
 * way a window holds a file it just wrote.
 */
import { savedLogins } from './logins.js';
import type {
  BrowserAction,
  BrowserHelpRequest,
  LiveBrowserInput,
  Message,
  MethodResults,
  PageBox,
  Run,
  Step,
  ToolCall,
} from '@harness/core';
import { primeAttachmentBytes } from '../../lib/attachmentUrl.js';
import type { CanvasFixtureContext } from './canvas.js';

export const BROWSING_BOT = 'bot_ledger';
export const BROWSING_THREAD = 'th_ledger_payout';
export const REPLAY_RUN = 'run_browse_payouts';
export const LIVE_RUN = 'run_browse_bank';

const W = 1280;
const H = 800;
const MIN = 60_000;
const isoAgo = (ms: number): string => new Date(Date.now() - ms).toISOString();
const inBrowser = (): boolean => typeof document !== 'undefined' && typeof document.createElement === 'function';
const param = (name: string): string | null => {
  try {
    return new URLSearchParams(globalThis.location?.search ?? '').get(name);
  } catch {
    return null;
  }
};

/* ------------------------------------------------------------------ */
/* Two made-up sites, drawn                                            */
/* ------------------------------------------------------------------ */

/* Where things are on the pages, shared by the drawing and the bot's actions so an outline lands on its button. */
const BOX = {
  navPayouts: { x: 16, y: 166, w: 188, h: 36 },
  exportCsv: { x: 1092, y: 86, w: 156, h: 38 },
  dateField: { x: 252, y: 196, w: 220, h: 40 },
  statusField: { x: 488, y: 196, w: 190, h: 40 },
  filterBtn: { x: 694, y: 196, w: 96, h: 40 },
  userId: { x: 476, y: 300, w: 328, h: 44 },
  password: { x: 476, y: 380, w: 328, h: 44 },
  signIn: { x: 476, y: 456, w: 328, h: 46 },
  codeRow: { x: 476, y: 330, w: 328, h: 58 },
  verify: { x: 476, y: 420, w: 328, h: 46 },
  last7: { x: 252, y: 186, w: 112, h: 34 },
  download: { x: 1108, y: 104, w: 140, h: 38 },
  humanBox: { x: 500, y: 316, w: 280, h: 64 },
} satisfies Record<string, PageBox>;

type SceneName = 'pay-home' | 'pay-payouts' | 'bank-login' | 'bank-code' | 'bank-check' | 'bank-statement' | 'elsewhere';

interface SceneState {
  date?: string;
  status?: string;
  filtered?: boolean;
  exported?: boolean;
  user?: string;
  code?: string;
  verified?: boolean;
  /** The human check's box, ticked by the person. */
  ticked?: boolean;
  last7?: boolean;
  host?: string;
}

const SCENES: Record<SceneName, { url: (s: SceneState) => string; title: string }> = {
  'pay-home': { url: () => 'https://dashboard.paylane.example/home', title: 'Home · Paylane' },
  'pay-payouts': { url: (s) => `https://dashboard.paylane.example/payouts${s.filtered ? '?date=2026-09-29&status=settled' : ''}`, title: 'Payouts · Paylane' },
  'bank-login': { url: () => 'https://portal.harborbank.example/signin', title: 'Sign in · Harbor Business' },
  'bank-code': { url: () => 'https://portal.harborbank.example/signin/verify', title: 'Verify it’s you · Harbor Business' },
  'bank-check': { url: () => 'https://portal.harborbank.example/verify', title: 'Just a moment… · Harbor Business' },
  'bank-statement': { url: (s) => `https://portal.harborbank.example/accounts/4471/activity${s.last7 ? '?range=7d' : ''}`, title: 'Account activity · Harbor Business' },
  elsewhere: { url: (s) => `https://${s.host ?? 'example.com'}/`, title: 'A page' },
};

const FONT = 'Geist, ui-sans-serif, system-ui, sans-serif';

function rr(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
}

function text(g: CanvasRenderingContext2D, s: string, x: number, y: number, size: number, color: string, weight = 400, align: CanvasTextAlign = 'left'): void {
  g.font = `${weight} ${size}px ${FONT}`;
  g.fillStyle = color;
  g.textAlign = align;
  g.textBaseline = 'middle';
  g.fillText(s, x, y);
}

function field(g: CanvasRenderingContext2D, b: PageBox, value: string, placeholder: string, label?: string, focus = false): void {
  if (label) text(g, label, b.x, b.y - 14, 13, '#4b5563', 500);
  rr(g, b.x, b.y, b.w, b.h, 8);
  g.fillStyle = '#ffffff';
  g.fill();
  g.lineWidth = focus ? 2 : 1;
  g.strokeStyle = focus ? '#0f766e' : '#d1d5db';
  g.stroke();
  text(g, value || placeholder, b.x + 14, b.y + b.h / 2, 15, value ? '#111827' : '#9ca3af');
}

function button(g: CanvasRenderingContext2D, b: PageBox, label: string, fill: string, ink = '#ffffff'): void {
  rr(g, b.x, b.y, b.w, b.h, 8);
  g.fillStyle = fill;
  g.fill();
  if (fill === '#ffffff') {
    g.strokeStyle = '#d1d5db';
    g.lineWidth = 1;
    g.stroke();
  }
  text(g, label, b.x + b.w / 2, b.y + b.h / 2, 14, ink, 600, 'center');
}

const PAYOUTS = [
  ['Sep 29', '$12,480.00', 'Settled', 'Harbor ••4471', 'po_1Q8xz'],
  ['Sep 29', '$9,215.40', 'Settled', 'Harbor ••4471', 'po_1Q8xr'],
  ['Sep 29', '$7,902.15', 'Settled', 'Harbor ••4471', 'po_1Q8xm'],
  ['Sep 29', '$4,100.00', 'In transit', 'Harbor ••4471', 'po_1Q8xk'],
  ['Sep 28', '$6,330.00', 'Settled', 'Harbor ••4471', 'po_1Q7wd'],
  ['Sep 27', '$3,812.60', 'Settled', 'Harbor ••4471', 'po_1Q6vb'],
  ['Sep 26', '$1,940.00', 'Failed', 'Harbor ••4471', 'po_1Q5ta'],
  ['Sep 26', '$8,060.25', 'Settled', 'Harbor ••4471', 'po_1Q5sz'],
  ['Sep 25', '$2,275.00', 'Settled', 'Harbor ••4471', 'po_1Q4qy'],
];

function drawPaylane(g: CanvasRenderingContext2D, scene: SceneName, s: SceneState): void {
  const teal = '#0f766e';
  g.fillStyle = '#f6f7f9';
  g.fillRect(0, 0, W, H);
  /* top bar */
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, W, 60);
  g.fillStyle = '#e5e7eb';
  g.fillRect(0, 60, W, 1);
  rr(g, 20, 18, 24, 24, 6);
  g.fillStyle = teal;
  g.fill();
  text(g, 'Paylane', 54, 30, 18, '#111827', 700);
  rr(g, 252, 14, 380, 32, 8);
  g.fillStyle = '#f3f4f6';
  g.fill();
  text(g, 'Search payments, customers, payouts', 268, 30, 13, '#9ca3af');
  g.beginPath();
  g.arc(1236, 30, 15, 0, Math.PI * 2);
  g.fillStyle = '#ccfbf1';
  g.fill();
  text(g, 'NW', 1236, 30, 11, teal, 700, 'center');
  /* sidebar */
  g.fillStyle = '#ffffff';
  g.fillRect(0, 61, 220, H - 61);
  g.fillStyle = '#e5e7eb';
  g.fillRect(220, 61, 1, H - 61);
  const nav = ['Home', 'Payments', 'Payouts', 'Customers', 'Reports', 'Settings'];
  const active = scene === 'pay-home' ? 0 : 2;
  nav.forEach((n, i) => {
    const y = 86 + i * 40;
    if (i === active) {
      rr(g, 16, y, 188, 36, 8);
      g.fillStyle = '#f0fdfa';
      g.fill();
    }
    text(g, n, 36, y + 18, 14, i === active ? teal : '#374151', i === active ? 600 : 500);
  });

  if (scene === 'pay-home') {
    text(g, 'Good morning, Northwind', 252, 104, 26, '#111827', 650);
    text(g, 'Here is where your money is today.', 252, 136, 14, '#6b7280');
    const cards: Array<[string, string, string]> = [
      ['Available balance', '$182,440.10', 'Updated 2 minutes ago'],
      ['Payouts this week', '$48,210.55', '14 payouts to Harbor ••4471'],
      ['Payments today', '$21,906.30', '312 successful · 4 refunded'],
    ];
    cards.forEach(([label, value, note], i) => {
      const x = 252 + i * 336;
      rr(g, x, 172, 316, 132, 12);
      g.fillStyle = '#ffffff';
      g.fill();
      g.strokeStyle = '#e5e7eb';
      g.lineWidth = 1;
      g.stroke();
      text(g, label, x + 20, 200, 13, '#6b7280', 500);
      text(g, value, x + 20, 240, 28, '#111827', 650);
      text(g, note, x + 20, 278, 12.5, '#6b7280');
    });
    rr(g, 252, 328, 988, 360, 12);
    g.fillStyle = '#ffffff';
    g.fill();
    g.strokeStyle = '#e5e7eb';
    g.stroke();
    text(g, 'Gross volume · last 30 days', 276, 360, 14, '#111827', 600);
    const bars = [38, 52, 47, 61, 58, 72, 66, 54, 63, 80, 77, 69, 85, 90, 74, 68, 88, 95, 81, 76, 92, 99, 86, 79, 94, 101, 97, 89, 104, 110];
    bars.forEach((b, i) => {
      const bh = b * 2.4;
      rr(g, 280 + i * 31.5, 660 - bh, 20, bh, 4);
      g.fillStyle = i >= bars.length - 7 ? teal : '#99f6e4';
      g.fill();
    });
    return;
  }

  /* Payouts */
  text(g, 'Payouts', 252, 104, 26, '#111827', 650);
  text(g, 'Money sent from your Paylane balance to your bank.', 252, 136, 14, '#6b7280');
  button(g, BOX.exportCsv, 'Export CSV', s.exported ? teal : '#ffffff', s.exported ? '#ffffff' : '#111827');
  field(g, BOX.dateField, s.date ?? '', 'Any date', 'Date');
  field(g, BOX.statusField, s.status ?? '', 'All statuses', 'Status');
  g.strokeStyle = '#6b7280';
  g.lineWidth = 1.5;
  g.beginPath();
  g.moveTo(BOX.statusField.x + BOX.statusField.w - 26, BOX.statusField.y + 17);
  g.lineTo(BOX.statusField.x + BOX.statusField.w - 21, BOX.statusField.y + 22);
  g.lineTo(BOX.statusField.x + BOX.statusField.w - 16, BOX.statusField.y + 17);
  g.stroke();
  button(g, BOX.filterBtn, 'Filter', teal);

  const rows = s.filtered ? PAYOUTS.filter((r) => r[0] === 'Sep 29' && r[2] === 'Settled') : PAYOUTS;
  const top = 262;
  rr(g, 252, top, 988, 52 + rows.length * 46, 12);
  g.fillStyle = '#ffffff';
  g.fill();
  g.strokeStyle = '#e5e7eb';
  g.lineWidth = 1;
  g.stroke();
  const cols = [276, 420, 600, 760, 960];
  ['Date', 'Amount', 'Status', 'Destination', 'Payout'].forEach((h, i) => text(g, h.toUpperCase(), cols[i]!, top + 26, 11, '#6b7280', 600));
  rows.forEach((r, i) => {
    const y = top + 52 + i * 46;
    g.fillStyle = '#f1f2f4';
    g.fillRect(253, y, 986, 1);
    text(g, r[0]!, cols[0]!, y + 23, 14, '#111827');
    text(g, r[1]!, cols[1]!, y + 23, 14, '#111827', 600);
    const tone = r[2] === 'Settled' ? ['#dcfce7', '#166534'] : r[2] === 'Failed' ? ['#fee2e2', '#991b1b'] : ['#fef3c7', '#92400e'];
    g.font = `600 12px ${FONT}`;
    const pw = g.measureText(r[2]!).width + 20;
    rr(g, cols[2]!, y + 12, pw, 22, 11);
    g.fillStyle = tone[0]!;
    g.fill();
    text(g, r[2]!, cols[2]! + pw / 2, y + 23, 12, tone[1]!, 600, 'center');
    text(g, r[3]!, cols[3]!, y + 23, 14, '#374151');
    text(g, r[4]!, cols[4]!, y + 23, 13, '#6b7280');
  });
  if (s.filtered) text(g, `${rows.length} payouts · $29,597.55`, 252, top + 52 + rows.length * 46 + 34, 13, '#6b7280', 500);
  if (s.exported) {
    rr(g, 892, 716, 348, 52, 10);
    g.fillStyle = '#111827';
    g.fill();
    text(g, 'payouts-2026-09-29.csv is downloading', 912, 742, 13.5, '#ffffff', 500);
  }
}

function drawHarbor(g: CanvasRenderingContext2D, scene: SceneName, s: SceneState): void {
  const navy = '#1e3a5f';
  g.fillStyle = '#eef2f6';
  g.fillRect(0, 0, W, H);
  g.fillStyle = navy;
  g.fillRect(0, 0, W, 64);
  g.strokeStyle = '#ffffff';
  g.lineWidth = 2.5;
  g.beginPath();
  g.moveTo(26, 40);
  g.quadraticCurveTo(38, 22, 50, 40);
  g.quadraticCurveTo(38, 30, 26, 40);
  g.stroke();
  text(g, 'Harbor Business', 62, 32, 18, '#ffffff', 650);

  if (scene === 'bank-statement') {
    text(g, 'Help', 1120, 32, 13.5, '#cbd5e1', 500);
    text(g, 'Sign out', 1186, 32, 13.5, '#cbd5e1', 500);
    text(g, 'Operating ••4471', 252, 104, 13, '#64748b', 600);
    text(g, 'Account activity', 252, 136, 26, '#0f172a', 650);
    button(g, BOX.download, 'Download', navy);
    const chips = ['Last 7 days', 'Last 30 days', 'This quarter'];
    chips.forEach((c, i) => {
      const b = { x: 252 + i * 124, y: BOX.last7.y, w: 112, h: 34 };
      const on = i === 0 && s.last7;
      rr(g, b.x, b.y, b.w, b.h, 17);
      g.fillStyle = on ? navy : '#ffffff';
      g.fill();
      g.strokeStyle = on ? navy : '#cbd5e1';
      g.lineWidth = 1;
      g.stroke();
      text(g, c, b.x + b.w / 2, b.y + 17, 13, on ? '#ffffff' : '#334155', 500, 'center');
    });
    const rows = [
      ['Sep 30', 'PAYLANE PAYOUT po_1Q8xz', '+12,480.00'],
      ['Sep 30', 'PAYLANE PAYOUT po_1Q8xr', '+9,215.40'],
      ['Sep 30', 'PAYLANE PAYOUT po_1Q8xm', '+7,902.15'],
      ['Sep 29', 'ACH DEBIT GUSTAV PAYROLL', '−31,204.88'],
      ['Sep 29', 'PAYLANE PAYOUT po_1Q7wd', '+6,330.00'],
      ['Sep 28', 'WIRE OUT HARLOW FOODS', '−1,240.00'],
      ['Sep 27', 'PAYLANE PAYOUT po_1Q6vb', '+3,812.60'],
      ['Sep 26', 'PAYLANE PAYOUT po_1Q5sz', '+8,060.25'],
    ];
    rr(g, 252, 240, 988, 52 + rows.length * 46, 10);
    g.fillStyle = '#ffffff';
    g.fill();
    g.strokeStyle = '#dbe2ea';
    g.stroke();
    text(g, 'DATE', 276, 266, 11, '#64748b', 600);
    text(g, 'DESCRIPTION', 400, 266, 11, '#64748b', 600);
    text(g, 'AMOUNT', 1216, 266, 11, '#64748b', 600, 'right');
    rows.forEach((r, i) => {
      const y = 292 + i * 46;
      g.fillStyle = '#eef2f6';
      g.fillRect(253, y, 986, 1);
      text(g, r[0]!, 276, y + 23, 14, '#0f172a');
      text(g, r[1]!, 400, y + 23, 14, '#0f172a', 500);
      text(g, r[2]!, 1216, y + 23, 14, r[2]!.startsWith('+') ? '#166534' : '#0f172a', 600, 'right');
    });
    return;
  }

  /* The sign-in card */
  rr(g, 420, 150, 440, scene === 'bank-code' || scene === 'bank-check' ? 420 : 460, 16);
  g.fillStyle = '#ffffff';
  g.fill();
  g.strokeStyle = '#dbe2ea';
  g.lineWidth = 1;
  g.stroke();
  if (scene === 'bank-login') {
    text(g, 'Sign in', 476, 210, 26, '#0f172a', 650);
    text(g, 'Business online banking', 476, 242, 14, '#64748b');
    field(g, BOX.userId, s.user ?? '', 'User ID', 'User ID');
    field(g, BOX.password, s.user ? '••••••••••••' : '', 'Password', 'Password');
    button(g, BOX.signIn, 'Sign in', navy);
    text(g, 'Forgot your user ID?', 476, 540, 13.5, navy, 500);
    return;
  }
  if (scene === 'bank-check') {
    /* A made-up human check, in the shape every site's takes: a box only a person ticks. */
    text(g, 'Just a moment…', 476, 210, 26, '#0f172a', 650);
    text(g, 'Confirm you are a person to continue to Harbor.', 476, 248, 14, '#475569');
    const b = BOX.humanBox;
    rr(g, b.x, b.y, b.w, b.h, 8);
    g.fillStyle = '#f8fafc';
    g.fill();
    g.strokeStyle = '#cbd5e1';
    g.lineWidth = 1;
    g.stroke();
    rr(g, b.x + 18, b.y + 20, 24, 24, 4);
    g.fillStyle = s.ticked ? navy : '#ffffff';
    g.fill();
    g.strokeStyle = s.ticked ? navy : '#94a3b8';
    g.lineWidth = 1.5;
    g.stroke();
    if (s.ticked) text(g, '✓', b.x + 30, b.y + 33, 16, '#ffffff', 700, 'center');
    text(g, 'I am human', b.x + 58, b.y + 33, 15, '#0f172a', 500);
    text(g, 'Protected by a check the agent never answers itself.', 476, 430, 13, '#64748b');
    return;
  }
  /* The one-time code */
  text(g, 'Check your phone', 476, 210, 26, '#0f172a', 650);
  text(g, 'Enter the 6-digit code we sent to (•••) •••-0142.', 476, 248, 14, '#475569');
  text(g, 'It expires in 10 minutes.', 476, 272, 14, '#475569');
  const code = s.code ?? '';
  for (let i = 0; i < 6; i += 1) {
    const x = BOX.codeRow.x + i * 56;
    rr(g, x, BOX.codeRow.y, 48, BOX.codeRow.h, 10);
    g.fillStyle = '#ffffff';
    g.fill();
    g.lineWidth = i === code.length ? 2 : 1;
    g.strokeStyle = i === code.length ? navy : '#cbd5e1';
    g.stroke();
    if (code[i]) text(g, code[i]!, x + 24, BOX.codeRow.y + 30, 26, '#0f172a', 600, 'center');
  }
  button(g, BOX.verify, code.length === 6 ? 'Verify' : 'Verify', code.length === 6 ? navy : '#94a3b8');
  text(g, 'Send a new code', 476, 500, 13.5, navy, 500);
}

function drawElsewhere(g: CanvasRenderingContext2D, s: SceneState): void {
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, W, H);
  text(g, s.host ?? 'example.com', 120, 140, 34, '#111827', 700);
  text(g, 'You opened this page yourself. Ledger can see it too.', 120, 190, 17, '#4b5563');
  for (let i = 0; i < 6; i += 1) {
    rr(g, 120, 250 + i * 34, 640 - (i % 3) * 90, 14, 7);
    g.fillStyle = '#e5e7eb';
    g.fill();
  }
}

/**
 * A page as the bot's browser would send it: a JPEG, base64. Null outside a
 * browser (the tests). `scale` is device pixels per CSS pixel, as the real
 * browser sizes a live frame to the pane's view (browser.view), up to 2.
 */
function drawPage(scene: SceneName, s: SceneState, scale = 1): string | null {
  if (!inBrowser()) return null;
  const c = document.createElement('canvas');
  c.width = Math.round(W * scale);
  c.height = Math.round(H * scale);
  const g = c.getContext('2d');
  if (!g || typeof g.roundRect !== 'function') return null;
  g.scale(scale, scale);
  if (scene.startsWith('pay-')) drawPaylane(g, scene, s);
  else if (scene.startsWith('bank-')) drawHarbor(g, scene, s);
  else drawElsewhere(g, s);
  return c.toDataURL('image/jpeg', 0.86).slice('data:image/jpeg;base64,'.length);
}

function bytesOf(base64: string): Uint8Array {
  const bin = atob(base64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

/* ------------------------------------------------------------------ */
/* The finished run: payouts pulled from the dashboard                 */
/* ------------------------------------------------------------------ */

interface ShotSeed {
  tool: string;
  args: Record<string, unknown>;
  result: string;
  scene: SceneName;
  state: SceneState;
}

const REPLAY: ShotSeed[] = [
  { tool: 'browser_navigate', args: { url: 'https://dashboard.paylane.example' }, result: 'Opened https://dashboard.paylane.example/home — "Home · Paylane".', scene: 'pay-home', state: {} },
  { tool: 'browser_click', args: { ref: 3 }, result: 'Clicked [3] link "Payouts". Now at https://dashboard.paylane.example/payouts.', scene: 'pay-payouts', state: {} },
  { tool: 'browser_type', args: { ref: 11, text: 'Sep 29' }, result: 'Typed "Sep 29" into [11] textbox "Date".', scene: 'pay-payouts', state: { date: 'Sep 29, 2026' } },
  { tool: 'browser_select', args: { ref: 12, value: 'Settled' }, result: 'Chose "Settled" in [12] combobox "Status".', scene: 'pay-payouts', state: { date: 'Sep 29, 2026', status: 'Settled' } },
  { tool: 'browser_click', args: { ref: 13 }, result: 'Clicked [13] button "Filter". 3 rows.', scene: 'pay-payouts', state: { date: 'Sep 29, 2026', status: 'Settled', filtered: true } },
  { tool: 'browser_click', args: { ref: 9 }, result: 'Clicked [9] button "Export CSV". A download started: payouts-2026-09-29.csv.', scene: 'pay-payouts', state: { date: 'Sep 29, 2026', status: 'Settled', filtered: true, exported: true } },
];

/** A made-up content hash per picture: 64 hex characters, stable across reloads. */
const shaFor = (i: number): string => `b10b5e${String(i).padStart(2, '0')}`.padEnd(64, 'a');

let primed = false;
/** Draw the run's pictures into the attachment cache, once. */
function primeReplay(): void {
  if (primed || !inBrowser()) return;
  primed = true;
  REPLAY.forEach((seed, i) => {
    const jpeg = drawPage(seed.scene, seed.state);
    if (jpeg) primeAttachmentBytes(shaFor(i), bytesOf(jpeg));
  });
}

function stepOf(runId: string, n: number, kind: Step['kind'], summary: string, agoMs: number, extra: Partial<Step> = {}): Step {
  return {
    id: `stp_${runId}_${n}`,
    runId,
    ordinal: n,
    kind,
    summary,
    model: kind === 'think' || kind === 'message' ? 'claude-sonnet-4-5' : null,
    tokensIn: kind === 'think' ? 6_200 : 0,
    tokensOut: kind === 'think' ? 310 : 0,
    tokensCached: 0,
    costUsd: kind === 'think' || kind === 'message' ? 0.011 : 0,
    costBasis: kind === 'think' || kind === 'message' ? 'estimated' : null,
    savingsUsd: null,
    baselineModel: null,
    baselineReason: null,
    baselineCostUsd: null,
    latencyMs: 1_400,
    createdAt: isoAgo(agoMs),
    reasoning: null,
    ...extra,
  };
}

function callOf(step: Step, tool: string, args: Record<string, unknown>, result: string | null, ok: boolean | null): ToolCall {
  return {
    id: `tc_${step.id}`,
    stepId: step.id,
    runId: step.runId,
    server: 'browser',
    tool,
    argsJson: JSON.stringify(args),
    resultJson: result === null ? null : JSON.stringify({ content: [{ type: 'text', text: result }] }),
    isReadOnly: false,
    ok,
    injection: null,
    createdAt: step.createdAt,
  };
}

function replayRun(): MethodResults['run.get'] {
  const started = 19 * MIN;
  const run: Run = {
    id: REPLAY_RUN,
    messageId: 'msg_browse_b1',
    threadId: BROWSING_THREAD,
    botId: BROWSING_BOT,
    status: 'done',
    prompt: 'The key is still broken. Pull Tuesday’s payouts from the Paylane dashboard in the browser instead.',
    error: null,
    tokensIn: 41_300,
    tokensOut: 1_920,
    tokensCached: 22_800,
    costUsd: 0.0962,
    startedAt: isoAgo(started),
    endedAt: isoAgo(started - 2 * MIN - 14_000),
    routineId: null,
    initiator: 'person',
    client: 'Initech',
  };
  const steps: Step[] = [];
  const toolCalls: ToolCall[] = [];
  steps.push(stepOf(REPLAY_RUN, 1, 'think', 'The API key cannot read payouts, so the dashboard it is.', started - 4_000));
  REPLAY.forEach((seed, i) => {
    const step = stepOf(REPLAY_RUN, i + 2, 'tool', `browser/${seed.tool}`, started - 12_000 - i * 19_000, { screenshotSha: shaFor(i), latencyMs: 2_100 });
    steps.push(step);
    toolCalls.push(callOf(step, seed.tool, seed.args, seed.result, true));
  });
  steps.push(stepOf(REPLAY_RUN, REPLAY.length + 2, 'message', 'Replied · 64 words', started - 2 * MIN - 10_000));
  return { run, steps, toolCalls };
}

function liveRun(): MethodResults['run.get'] {
  const started = 2 * MIN;
  const run: Run = {
    id: LIVE_RUN,
    messageId: 'msg_browse_b2',
    threadId: BROWSING_THREAD,
    botId: BROWSING_BOT,
    status: 'running',
    prompt: 'Now match them against the Harbor statement.',
    error: null,
    tokensIn: 9_800,
    tokensOut: 410,
    tokensCached: 6_100,
    costUsd: 0.0231,
    startedAt: isoAgo(started),
    endedAt: null,
    routineId: null,
    initiator: 'person',
    client: 'Initech',
  };
  const think = stepOf(LIVE_RUN, 1, 'think', 'Three of the four Sep 29 payouts should be on the statement by now.', started - 3_000);
  const nav = stepOf(LIVE_RUN, 2, 'tool', 'browser/browser_navigate', started - 9_000);
  return { run, steps: [think, nav], toolCalls: [callOf(nav, 'browser_navigate', { url: 'https://portal.harborbank.example' }, 'Opened https://portal.harborbank.example/signin.', true)] };
}

function message(id: string, kind: 'human' | 'bot', body: string, agoMs: number): Message {
  return {
    id,
    threadId: BROWSING_THREAD,
    authorKind: kind,
    authorId: kind === 'bot' ? BROWSING_BOT : 'user',
    bodyMd: body,
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: null,
    triggerDepth: 0,
    createdAt: isoAgo(agoMs),
  };
}

/** The two runs, arriving in the payout thread as the daemon would announce them. */
function playIntoThread(ctx: CanvasFixtureContext): void {
  primeReplay();
  const done = replayRun();
  const live = liveRun();
  const say = (m: Message): void => ctx.emit('message.created', { message: m });
  say(message('msg_browse_h1', 'human', done.run.prompt, 20 * MIN));
  say(
    message(
      'msg_browse_b1',
      'bot',
      'Done, from the dashboard. Tuesday (Sep 29) had **3 settled payouts, $29,597.55**, plus one still in transit for $4,100.00. I exported them as `payouts-2026-09-29.csv`. Next I would check them against the Harbor statement.',
      17 * MIN,
    ),
  );
  ctx.emit('run.updated', { run: done.run });
  for (const step of done.steps) ctx.emit('step.created', { step, toolCall: done.toolCalls.find((t) => t.stepId === step.id) ?? null });
  say(message('msg_browse_h2', 'human', live.run.prompt, 3 * MIN));
  say(message('msg_browse_b2', 'bot', 'Opening the Harbor portal to find those three on the statement.', 2 * MIN));
  ctx.emit('run.updated', { run: live.run });
  for (const step of live.steps) ctx.emit('step.created', { step, toolCall: live.toolCalls.find((t) => t.stepId === step.id) ?? null });
}

/* ------------------------------------------------------------------ */
/* The live browser                                                    */
/* ------------------------------------------------------------------ */

interface Session {
  watching: boolean;
  /** Bumped whenever the script is stopped, so a step already scheduled does nothing. */
  gen: number;
  control: 'bot' | 'person';
  scene: SceneName;
  state: SceneState;
  history: Array<{ scene: SceneName; state: SceneState }>;
  /** Where the bot's script is. */
  at: number;
  help: BrowserHelpRequest | null;
  helped: boolean;
  /** How big the pane shows the picture, in device pixels; live frames are drawn for it. */
  view: { width: number; height: number } | null;
  /** The person opened it in a window on the computer too (browser.window). */
  windowed: boolean;
}

const session: Session = {
  watching: false,
  gen: 0,
  control: 'bot',
  scene: 'bank-login',
  state: {},
  history: [],
  at: 0,
  help: null,
  helped: false,
  view: null,
  windowed: false,
};

function urlOf(): string {
  return SCENES[session.scene].url(session.state);
}

function frame(ctx: CanvasFixtureContext): void {
  if (!session.watching) return;
  /* Like castSize in the browser package: the view, never past the page's 2x, never under its CSS size. */
  const scale = session.view ? Math.min(2, Math.max(1, session.view.width / W, session.view.height / H)) : 1;
  const data = drawPage(session.scene, session.state, scale);
  if (!data) return;
  const title = session.scene === 'elsewhere' ? (session.state.host ?? 'A page') : SCENES[session.scene].title;
  ctx.emit('browser.frame', { botId: BROWSING_BOT, frame: { data, w: W, h: H, url: urlOf(), title } });
}

function go(scene: SceneName, state: SceneState): void {
  session.history.push({ scene: session.scene, state: session.state });
  session.scene = scene;
  session.state = state;
}

function act(ctx: CanvasFixtureContext, tool: string, label: string, box: PageBox | null): void {
  const action: BrowserAction = { tool, label, box, url: urlOf(), at: new Date().toISOString() };
  ctx.emit('browser.action', { botId: BROWSING_BOT, action });
}

function askForHelp(ctx: CanvasFixtureContext): BrowserHelpRequest {
  const check = param('help') === 'check';
  const request: BrowserHelpRequest = {
    botId: BROWSING_BOT,
    runId: LIVE_RUN,
    threadId: BROWSING_THREAD,
    reason: check
      ? 'portal.harborbank.example wants to see a person. Do the check in the browser, and it carries on by itself.'
      : 'Harbor sent a 6-digit code to your phone. Type it in and press Verify, then hand the browser back.',
    at: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 10 * MIN).toISOString(),
    ...(check ? { kind: 'human_check' as const, host: 'portal.harborbank.example', url: 'https://portal.harborbank.example/verify' } : {}),
  };
  session.help = request;
  session.scene = check ? 'bank-check' : 'bank-code';
  session.state = check ? {} : { code: '' };
  ctx.emit('browser.help', { request });
  return request;
}

function endHelp(ctx: CanvasFixtureContext, outcome: 'handed_back' | 'declined' | 'expired' | 'cancelled'): void {
  if (!session.help) return;
  session.help = null;
  session.helped = true;
  ctx.emit('browser.helpEnded', { botId: BROWSING_BOT, runId: LIVE_RUN, outcome });
}

/**
 * The bot's part, one step every couple of seconds. Signs in, meets the code
 * wall and asks; once the person has been and gone, reads the statement,
 * round and round, so there is always something to watch.
 */
const SCRIPT: Array<(ctx: CanvasFixtureContext) => 'wait' | void> = [
  (ctx) => {
    go('bank-login', {});
    act(ctx, 'browser_navigate', 'Opened portal.harborbank.example', null);
  },
  (ctx) => {
    session.state = { user: 'northwind-ops' };
    act(ctx, 'browser_type', 'Typed into User ID', BOX.userId);
  },
  (ctx) => {
    act(ctx, 'browser_click', 'Clicked “Sign in”', BOX.signIn);
  },
  (ctx) => {
    if (session.helped) {
      go('bank-statement', {});
      return;
    }
    act(ctx, 'browser_signin_required', 'Asked you for the code', BOX.codeRow);
    askForHelp(ctx);
    return 'wait';
  },
  (ctx) => {
    if (session.scene !== 'bank-statement') go('bank-statement', {});
    act(ctx, 'browser_navigate', 'Opened Account activity', null);
  },
  (ctx) => {
    session.state = { last7: true };
    act(ctx, 'browser_click', 'Clicked “Last 7 days”', BOX.last7);
  },
  (ctx) => {
    act(ctx, 'browser_read', 'Read the page', null);
  },
  (ctx) => {
    act(ctx, 'browser_click', 'Clicked “Download”', BOX.download);
  },
];

const STEP_MS = 2_600;

function runScript(ctx: CanvasFixtureContext, delay = STEP_MS): void {
  const gen = session.gen;
  ctx.later(delay, () => {
    if (gen !== session.gen || !session.watching || session.control !== 'bot' || session.help) return;
    const step = SCRIPT[session.at % SCRIPT.length]!;
    session.at += 1;
    /* After the statement's last step, round again from the statement. */
    if (session.at >= SCRIPT.length) session.at = 4;
    const out = step(ctx);
    /* The picture a beat after the action, as a real page settles after a click. */
    ctx.later(380, () => frame(ctx));
    if (out !== 'wait') runScript(ctx);
  });
}

/** A slow heartbeat, so the page looks alive while nobody acts on it. */
function heartbeat(ctx: CanvasFixtureContext): void {
  const gen = session.gen;
  ctx.later(4_000, () => {
    if (gen !== session.gen || !session.watching) return;
    frame(ctx);
    heartbeat(ctx);
  });
}

function stop(): void {
  session.gen += 1;
}

function state(ctx: CanvasFixtureContext): void {
  ctx.emit('browser.state', { botId: BROWSING_BOT, control: session.control, url: urlOf(), running: true, window: session.windowed, canWindow: !session.windowed });
}

/** The person's input, while they have the page: enough of a page to answer it. */
function input(ctx: CanvasFixtureContext, e: LiveBrowserInput): void {
  const inside = (b: PageBox, x: number, y: number): boolean => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
  switch (e.kind) {
    case 'type':
    case 'paste':
      if (session.scene === 'bank-code') session.state = { code: `${session.state.code ?? ''}${e.text.replace(/\D/g, '')}`.slice(0, 6) };
      break;
    case 'key':
      if (session.scene === 'bank-code' && e.key === 'Backspace') session.state = { code: (session.state.code ?? '').slice(0, -1) };
      if (session.scene === 'bank-code' && e.key === 'Enter' && (session.state.code ?? '').length === 6) go('bank-statement', {});
      break;
    case 'click':
      if (session.scene === 'bank-code' && inside(BOX.verify, e.x, e.y) && (session.state.code ?? '').length === 6) go('bank-statement', {});
      if (session.scene === 'bank-statement' && inside(BOX.last7, e.x, e.y)) session.state = { last7: !session.state.last7 };
      if (session.scene === 'bank-check' && inside(BOX.humanBox, e.x, e.y)) session.state = { ticked: true };
      break;
    case 'navigate':
      go('elsewhere', { host: new URL(e.url).host });
      break;
    case 'history': {
      if (e.action === 'back') {
        const prev = session.history.pop();
        if (prev) {
          session.scene = prev.scene;
          session.state = prev.state;
        }
      }
      break;
    }
    default:
  }
  ctx.later(120, () => frame(ctx));
}

/* ------------------------------------------------------------------ */
/* The answers                                                         */
/* ------------------------------------------------------------------ */

let announced = false;

export function canvasBrowserFixture(method: string, params: Record<string, unknown>, ctx: CanvasFixtureContext): unknown {
  const botId = typeof params['botId'] === 'string' ? params['botId'] : null;
  switch (method) {
    case 'thread.get':
      /* Not an answer: the thread loads as it always did, then Ledger's two browsing runs arrive in it. */
      if (params['threadId'] === BROWSING_THREAD && inBrowser()) ctx.later(160, () => playIntoThread(ctx));
      return undefined;
    case 'run.get':
      if (params['runId'] === REPLAY_RUN) {
        primeReplay();
        return replayRun();
      }
      if (params['runId'] === LIVE_RUN) return liveRun();
      return undefined;
    case 'browser.helpRequests': {
      const ask = param('help');
      if (!announced && (ask === '1' || ask === 'later' || ask === 'check')) {
        announced = true;
        if (ask === 'later') {
          ctx.later(3_000, () => askForHelp(ctx));
          return [];
        }
        const r = askForHelp(ctx);
        return [r];
      }
      return session.help ? [session.help] : [];
    }
    case 'browser.field': {
      if (botId !== BROWSING_BOT) return undefined;
      const here = session.scene === 'bank-login' && session.control === 'person';
      return here && !session.state.user
        ? { kind: 'username', box: BOX.userId, logins: savedLogins().filter((l) => l.site === 'trader.example.com') }
        : { kind: null, asking: session.scene === 'bank-login' || session.scene === 'bank-code' };
    }
    case 'browser.fill':
      if (botId !== BROWSING_BOT) return undefined;
      session.state = { user: 'northwind-ops' };
      ctx.later(120, () => frame(ctx));
      return { ok: true, text: '' };
    case 'browser.watch':
      if (botId !== BROWSING_BOT) return undefined;
      stop();
      session.watching = true;
      if (!session.help) session.control = 'bot';
      ctx.later(60, () => {
        state(ctx);
        frame(ctx);
      });
      if (!session.help) runScript(ctx, 1_400);
      heartbeat(ctx);
      return { ok: true };
    case 'browser.view': {
      if (botId !== BROWSING_BOT) return undefined;
      const width = Number(params['width']);
      const height = Number(params['height']);
      if (width > 0 && height > 0) session.view = { width, height };
      ctx.later(30, () => frame(ctx));
      return { ok: true };
    }
    case 'browser.unwatch':
      if (botId !== BROWSING_BOT) return undefined;
      session.watching = false;
      stop();
      return { ok: true };
    case 'browser.control':
      if (botId !== BROWSING_BOT) return undefined;
      session.control = params['action'] === 'takeover' ? 'person' : 'bot';
      stop();
      ctx.later(40, () => state(ctx));
      if (session.control === 'bot') {
        endHelp(ctx, 'handed_back');
        runScript(ctx, 1_200);
      }
      heartbeat(ctx);
      return { ok: true };
    case 'browser.input':
      if (botId !== BROWSING_BOT) return undefined;
      if (session.control === 'person') input(ctx, params['event'] as LiveBrowserInput);
      return { ok: session.control === 'person' };
    case 'browser.window': {
      if (botId !== BROWSING_BOT) return undefined;
      const on = params['on'] === true;
      session.windowed = on;
      ctx.later(40, () => state(ctx));
      const result: MethodResults['browser.window'] = on
        ? { ok: true, text: 'It is open in a window on this computer too. Do what the site asks there or here; closing the window brings it back to the canvas.' }
        : { ok: true, text: 'It is back in the canvas.' };
      return result;
    }
    case 'browser.continueHelp':
      if (botId !== BROWSING_BOT) return undefined;
      session.scene = 'bank-statement';
      session.state = {};
      endHelp(ctx, 'handed_back');
      if (session.watching) {
        stop();
        heartbeat(ctx);
        runScript(ctx, 900);
      }
      return { ok: true };
    case 'browser.declineHelp':
      if (botId !== BROWSING_BOT) return undefined;
      endHelp(ctx, 'declined');
      /* Carries on without: skips the statement it could not reach and reads what it can. */
      if (session.watching) {
        stop();
        heartbeat(ctx);
        runScript(ctx, 900);
      }
      return { ok: true };
    default:
      return undefined;
  }
}
