/** Small formatting helpers. Numbers are rendered tabular everywhere they line up. */

export function formatClock(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

export function formatDay(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function formatRelative(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return 'never';
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return 'never';
  const secs = Math.round((now - t) / 1000);
  const abs = Math.abs(secs);
  const ahead = secs < 0;
  const say = (n: number, unit: string): string => {
    const body = `${n} ${unit}${n === 1 ? '' : 's'}`;
    return ahead ? `in ${body}` : `${body} ago`;
  };
  if (abs < 45) return ahead ? 'in a moment' : 'just now';
  if (abs < 3600) return say(Math.round(abs / 60), 'min');
  if (abs < 86400) return say(Math.round(abs / 3600), 'hr');
  if (abs < 86400 * 7) return say(Math.round(abs / 86400), 'day');
  return formatDay(iso);
}

/** Elapsed wall time for a run card: 1.4s, 38s, 2m 04s, 1h 12m. */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '0s';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const secs = ms / 1000;
  if (secs < 10) return `${secs.toFixed(1)}s`;
  if (secs < 60) return `${Math.round(secs)}s`;
  const m = Math.floor(secs / 60);
  if (m < 60) return `${m}m ${String(Math.floor(secs % 60)).padStart(2, '0')}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${String(m % 60).padStart(2, '0')}m`;
}

export function formatTokens(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`;
  return `${(n / 1_000_000).toFixed(1)}M`;
}

/** Pretty-print a JSON blob that arrived as a string, without throwing on junk. */
export function prettyJson(raw: string | null | undefined): string {
  if (raw == null || raw === '') return '';
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

export function parseJsonObject(raw: string | null | undefined): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>;
    return null;
  } catch {
    return null;
  }
}

/** Relative luminance, used to pick readable foreground text on the accent. */
export function readableOn(hex: string): string {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return '#ffffff';
  let h = m[1] as string;
  if (h.length === 3) {
    h = h
      .split('')
      .map((c) => c + c)
      .join('');
  }
  const channel = (i: number): number => {
    const v = parseInt(h.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const lum = 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
  return lum > 0.45 ? '#0d1512' : '#ffffff';
}

/**
 * A file size somebody can read at a glance.
 *
 * Lived inside MessageRow until the artifact viewer needed the same answer.
 * Two copies of a formatter is how "11 KB" and "11.0 KB" end up on the same
 * screen.
 */
export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

/**
 * An agent's role shown on a line of its own: the first letter capitalised.
 *
 * Roles are stored as the template wrote them -- lower-case, so they also read
 * inside a sentence ("this agent keeps track of unpaid invoices") -- and an
 * agent made from a template carries that. On a card or under a name the line
 * starts a sentence of its own, so it gets a capital here, in one place,
 * rather than by changing what is stored.
 */
export function roleLine(role: string | null | undefined): string {
  const text = (role ?? '').trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : '';
}

/**
 * Money as a person reads it: dollars and cents, the way a bill reads (UX
 * sweep A-40: "$0.0061" was a figure for engineers). The one helper for every
 * amount outside Advanced mode's step-by-step figures: the receipt line under
 * an answer, the receipt page's summary, Approvals' receipts, Spend and
 * Performance. An amount under a cent says so -- "under $0.01" -- rather than
 * rounding to "$0.00", which would read as free. The exact figure ("$0.021")
 * stays in Advanced mode's steps on the receipt page (core `formatUsd`).
 */
export function formatCents(usd: number | null | undefined): string {
  if (usd === null || usd === undefined || !Number.isFinite(usd)) return '—';
  if (usd === 0) return '$0.00';
  if (usd > 0 && usd < 0.005) return 'under $0.01';
  return `$${usd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** A model's display name when the account knows it ("Claude Sonnet 4.5"), else its id. */
export function modelName(models: ReadonlyArray<{ id: string; name: string }>, id: string): string {
  return models.find((m) => m.id === id)?.name || id;
}
