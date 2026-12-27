import { NEX_JOB_WORDS, NEX_OUTCOME_WORDS, nexCostWords, type FirstAnswerView, type NexShareView, type NexSharedRow } from '@harness/core';

/** Words Settings says in more than one place, or that a test holds to. */

export const SHARED_ITEMS = ['Kind of job (for example "spreadsheet")', 'Approved, turned down or undone', 'Model, cost and time, rounded, which Lobstack already bills'];
export const NEVER_SHARED_ITEMS = ['Your messages', 'Your files and documents', 'Names, emails and keys'];

/** The line under the list: what is waiting, and when it goes. */
export function waitingLine(v: Pick<NexShareView, 'on' | 'signedIn' | 'waiting' | 'nextSendAt'>, now = Date.now()): string | null {
  if (!v.on) return null;
  if (!v.signedIn) return 'Log in to Lobstack to share. Nothing is sent until you do.';
  if (!v.waiting) return 'Nothing counted yet. Runs on Lobstack are counted as they finish.';
  const n = `${v.waiting} ${v.waiting === 1 ? 'run' : 'runs'} counted`;
  const at = v.nextSendAt ? Date.parse(v.nextSendAt) : Number.NaN;
  if (!Number.isFinite(at) || at <= now) return `${n}, sent as weekly totals next.`;
  const days = Math.max(1, Math.round((at - now) / 86_400_000));
  return `${n}, sent as weekly totals in about ${days} ${days === 1 ? 'day' : 'days'}.`;
}

/** "18s", "3m", "1h 5m": short, so the whole row fits. */
export function shortDuration(ms: number): string {
  const secs = Math.round(Math.max(0, ms) / 1000);
  if (secs < 60) return `${secs}s`;
  const mins = Math.round(secs / 60);
  if (mins < 60) return `${mins}m`;
  return mins % 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins / 60}h`;
}

/** "Dec 14": the Monday a week starts on. */
function weekWords(week: string): string {
  const [y, w] = week.split('-W').map(Number) as [number, number];
  const jan4 = Date.UTC(y, 0, 4);
  const monday = jan4 - ((new Date(jan4).getUTCDay() || 7) - 1) * 86_400_000 + (w - 1) * 7 * 86_400_000;
  const d = new Date(monday);
  return Number.isNaN(d.getTime()) ? week : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/** "5k–20k": a typical run and a long one (9 in 10 are at most it). One value when they are the same. */
const range = (a: string, b: string): string => (a === b || `$${b}` === a ? a : `${a}–${b}`);

const tokenWords = (n: number): string => (n >= 1000 ? `${n / 1000}k` : String(n));

/** One weekly total that went, every field it carried. */
export function sharedWords(row: NexSharedRow['row']): { name: string; note: string } {
  const model = row.model === 'other' ? 'Another model' : row.model;
  const cost = range(nexCostWords(row.costP50).replaceAll('about ', ''), nexCostWords(row.costP90).replaceAll('about ', '').replaceAll('$', ''));
  const tokens = range(tokenWords(row.tokensP50), tokenWords(row.tokensP90));
  const time = range(shortDuration(row.secondsP50 * 1000), shortDuration(row.secondsP90 * 1000));
  return { name: NEX_JOB_WORDS[row.jobType], note: [`Week of ${weekWords(row.week)}`, model, NEX_OUTCOME_WORDS[row.outcome], cost, `${tokens} tokens`, time].join(' · ') };
}

/** A real placeholder: shown in the empty box, never saved, never sent, never exported. */
export const KNOWLEDGE_PLACEHOLDER = [
  'For example:',
  '- We are a six-person design studio in Lisbon.',
  '- Our clients are small architecture firms.',
  '- Quotes are in euros, with VAT shown separately.',
  '- Reports start with a two-line summary, details after.',
].join('\n');

function words(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

/** What the knowledge costs, in plain words: how long it is, and that every request carries it. */
export function knowledgeCostHint(text: string): string {
  const t = text.trim();
  if (!t) return 'Every agent reads this before every request. Write the facts you would otherwise repeat in each conversation.';
  const w = words(t);
  return `Every agent reads these ${w} ${w === 1 ? 'word' : 'words'} before every request, so each one costs a little more. Keep it to what matters.`;
}

/** The notices file the UI build puts beside index.html (scripts/third-party-licenses.mjs). */
export const LICENSES_HREF = '/THIRD_PARTY_LICENSES.txt';

/** "On 2 Nov, 10:03" -- short, in the person's own clock. */
function when(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

/** What the switch's one line says, for each state it can be in. */
export function shareHint(view: FirstAnswerView): string {
  if (view.share.sentAt) return `Sent once, on ${when(view.share.sentAt)}. Nothing else is ever sent.`;
  if (view.backfilled) return 'Only a time measured as it happened is sent, so this one stays on this computer.';
  if (view.share.asked && !view.share.on) return 'You said no, so it stays on this computer. Turn this on to send it once.';
  return 'Sends only this number, your system and the app version to Lobstack, once. Nothing about you or your work.';
}

/**
 * Where the key that unlocks saved secrets lives, said as it is: on a machine
 * where the keychain was unavailable the key is a file beside the vault, and
 * the forms used to promise "your credential store" whatever the truth.
 */
export function vaultKeyCopy(source: 'keychain' | 'file' | 'environment'): string {
  if (source === 'keychain') return 'Encrypted on this computer; the key is kept in your system keychain.';
  if (source === 'environment') return 'Encrypted on this computer, with a key given to Lobstack’s background service when it started.';
  return 'Encrypted on this computer; the key is kept in a protected file next to them, so a copy of this folder includes both.';
}
