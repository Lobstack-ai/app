/*
 * CHARTS IN DOCUMENTS.
 *
 * A bot writes a chart the way it writes a table: as text, in a fence it can
 * get right without a library.
 *
 *     ```chart
 *     type: bar
 *     title: Revenue by region
 *     labels: EMEA, APAC, AMER
 *     series: 2025 = 1.2, 0.4, 2.1
 *     series: 2026 = 1.5, 0.6, 2.4
 *     unit: $m
 *     ```
 *
 * One parser, here, and two renderers: `chartSvg` below for the screen and
 * the printed PDF, and a native Word chart in the server's docx writer -- so
 * the numbers in the Word file are a real, editable chart, not a picture.
 *
 * A chart that does not parse is not dropped: the fence falls back to a code
 * block, so whatever the bot wrote is still on the page to be fixed.
 */

export type ChartType = 'bar' | 'line' | 'pie';

export interface ChartSeries {
  name: string;
  values: number[];
}

export interface ChartSpec {
  type: ChartType;
  title: string;
  labels: string[];
  series: ChartSeries[];
  /** Shown on the value axis and after values: "$m", "%", "users". */
  unit: string;
}

export const CHART_LIMITS = { labels: 60, series: 8 } as const;

const TYPES: Record<string, ChartType> = {
  bar: 'bar',
  bars: 'bar',
  column: 'bar',
  columns: 'bar',
  line: 'line',
  lines: 'line',
  pie: 'pie',
  donut: 'pie',
};

function splitList(raw: string): string[] {
  return raw
    .split(/[,|]/)
    .map((s) => s.trim())
    .filter((s, i, all) => s !== '' || i < all.length - 1);
}

function number(raw: string): number | null {
  const cleaned = raw.replace(/[\s$€£%_]/g, '');
  if (cleaned === '' || !/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(cleaned)) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

/** The spec, or null when it is not a chart this can draw honestly. */
export function parseChart(source: string): ChartSpec | null {
  let type: ChartType | null = null;
  let title = '';
  let unit = '';
  let labels: string[] = [];
  const series: ChartSeries[] = [];

  for (const rawLine of source.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^([a-zA-Z]+)\s*:\s*(.*)$/.exec(line);
    if (!m) return null;
    const key = m[1]!.toLowerCase();
    const value = m[2]!.trim();
    switch (key) {
      case 'type':
        type = TYPES[value.toLowerCase()] ?? null;
        if (!type) return null;
        break;
      case 'title':
        title = value;
        break;
      case 'unit':
      case 'units':
        unit = value;
        break;
      case 'labels':
      case 'categories':
      case 'x':
        labels = splitList(value);
        break;
      case 'series':
      case 'data':
      case 'values': {
        const eq = value.indexOf('=');
        const name = eq >= 0 ? value.slice(0, eq).trim() : '';
        const nums = splitList(eq >= 0 ? value.slice(eq + 1) : value).map(number);
        if (nums.some((n) => n === null)) return null;
        series.push({ name: name || `Series ${series.length + 1}`, values: nums as number[] });
        break;
      }
      default:
        // An unknown key is ignored rather than fatal: a model adding
        // `colors:` should still get its chart.
        break;
    }
  }

  if (!type || series.length === 0) return null;
  if (labels.length === 0) labels = series[0]!.values.map((_, i) => String(i + 1));
  if (labels.length > CHART_LIMITS.labels || series.length > CHART_LIMITS.series) return null;
  // Every series must have one value per label: a chart that silently drops
  // or pads a number is a chart that lies.
  if (series.some((s) => s.values.length !== labels.length)) return null;
  if (type === 'pie') {
    if (series.length !== 1) return null;
    if (series[0]!.values.some((v) => v < 0) || series[0]!.values.every((v) => v === 0)) return null;
  }
  return { type, title, labels, series, unit };
}

/* ------------------------------------------------------------------ */
/* Numbers                                                             */
/* ------------------------------------------------------------------ */

/** Round, human tick steps: 1, 2, 2.5, 5 × 10^n. */
export function niceTicks(min: number, max: number, count = 5): number[] {
  const lo = Math.min(0, min);
  const hi = Math.max(0, max);
  if (lo === hi) return [0, 1];
  const raw = (hi - lo) / Math.max(1, count - 1);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((f) => f * mag).find((s) => s >= raw) ?? 10 * mag;
  const start = Math.floor(lo / step) * step;
  const ticks: number[] = [];
  for (let v = start; v <= hi + step * 1e-9; v += step) ticks.push(Number(v.toFixed(10)));
  if (ticks[ticks.length - 1]! < hi) ticks.push(Number((ticks[ticks.length - 1]! + step).toFixed(10)));
  return ticks;
}

export function formatChartValue(v: number, unit = ''): string {
  const abs = Math.abs(v);
  const text =
    abs >= 1e9 ? `${trimZeros((v / 1e9).toFixed(1))}B`
    : abs >= 1e6 ? `${trimZeros((v / 1e6).toFixed(1))}M`
    : abs >= 1e4 ? `${trimZeros((v / 1e3).toFixed(1))}k`
    : Number.isInteger(v) ? v.toLocaleString('en-US')
    : trimZeros(v.toFixed(abs < 1 ? 2 : 1));
  if (!unit) return text;
  if (/^[$€£]/.test(unit)) return `${unit.charAt(0)}${text}${unit.slice(1)}`;
  if (unit === '%') return `${text}%`;
  return `${text} ${unit}`;
}

function trimZeros(s: string): string {
  return s.includes('.') ? s.replace(/\.?0+$/, '') : s;
}

/* ------------------------------------------------------------------ */
/* SVG                                                                 */
/* ------------------------------------------------------------------ */

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** A label cut to fit a width, estimated: 0.58em per character at 12px. */
function fit(label: string, width: number, px = 12): string {
  const max = Math.max(1, Math.floor(width / (px * 0.58)));
  return label.length <= max ? label : `${label.slice(0, Math.max(1, max - 1))}…`;
}

const W = 640;
const H = 340;

/**
 * The chart as an SVG figure, for HTML.
 *
 * Colours are classes (`chart__s1` …), not literals: the page's stylesheet
 * maps them to theme tokens, so a chart is legible in both themes and in
 * print. Every text node is escaped. A table with the same numbers follows
 * for screen readers, because a picture of numbers is not the numbers.
 */
export function chartSvg(spec: ChartSpec): string {
  const body = spec.type === 'pie' ? pie(spec) : axes(spec);
  const label = `${spec.title || 'Chart'}: ${spec.type} chart`;
  return (
    `<figure class="chart chart--${spec.type}">` +
    (spec.title ? `<figcaption class="chart__title">${esc(spec.title)}</figcaption>` : '') +
    `<svg class="chart__svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}" preserveAspectRatio="xMidYMid meet">${body}</svg>` +
    dataTable(spec) +
    `</figure>`
  );
}

function legend(spec: ChartSpec, y: number): string {
  if (spec.series.length < 2) return '';
  let x = 56;
  let out = '';
  spec.series.forEach((s, i) => {
    const name = fit(s.name, 140);
    out +=
      `<rect class="chart__s${(i % 6) + 1}" x="${x}" y="${y - 9}" width="10" height="10" rx="2"/>` +
      `<text class="chart__legend" x="${x + 15}" y="${y}">${esc(name)}</text>`;
    x += 15 + name.length * 7 + 18;
  });
  return out;
}

function axes(spec: ChartSpec): string {
  const all = spec.series.flatMap((s) => s.values);
  const ticks = niceTicks(Math.min(...all), Math.max(...all));
  const lo = ticks[0]!;
  const hi = ticks[ticks.length - 1]!;
  const top = spec.series.length > 1 ? 40 : 18;
  const left = 56;
  const right = spec.type === 'line' && spec.series.length > 1 ? 110 : 16;
  const bottom = 40;
  const plotW = W - left - right;
  const plotH = H - top - bottom;
  const y = (v: number): number => top + plotH - ((v - lo) / (hi - lo)) * plotH;
  const n = spec.labels.length;
  const slot = plotW / n;

  let out = legend(spec, 20);
  // Gridlines and value labels: light, behind everything.
  for (const t of ticks) {
    const ty = y(t).toFixed(1);
    out +=
      `<line class="${t === 0 ? 'chart__zero' : 'chart__grid'}" x1="${left}" x2="${W - right}" y1="${ty}" y2="${ty}"/>` +
      `<text class="chart__tick" x="${left - 8}" y="${ty}" dy="0.32em" text-anchor="end">${esc(formatChartValue(t, spec.unit))}</text>`;
  }
  // Category labels, thinned when they would collide.
  const every = Math.max(1, Math.ceil((n * 44) / plotW));
  spec.labels.forEach((l, i) => {
    if (i % every !== 0) return;
    const cx = left + slot * (i + 0.5);
    out += `<text class="chart__cat" x="${cx.toFixed(1)}" y="${H - bottom + 18}" text-anchor="middle">${esc(fit(l, slot * every - 6))}</text>`;
  });

  if (spec.type === 'bar') {
    const groups = spec.series.length;
    const inner = slot * 0.72;
    const barW = inner / groups;
    const direct = n * groups <= 12;
    spec.series.forEach((s, si) => {
      s.values.forEach((v, i) => {
        const x = left + slot * i + (slot - inner) / 2 + barW * si;
        const y0 = y(0);
        const y1 = y(v);
        const yTop = Math.min(y0, y1);
        const h = Math.max(1, Math.abs(y1 - y0));
        out +=
          `<rect class="chart__s${(si % 6) + 1}" x="${(x + 1).toFixed(1)}" y="${yTop.toFixed(1)}" width="${Math.max(1, barW - 2).toFixed(1)}" height="${h.toFixed(1)}" rx="2">` +
          `<title>${esc(`${s.name} · ${spec.labels[i]}: ${formatChartValue(v, spec.unit)}`)}</title></rect>`;
        if (direct) {
          const ly = v >= 0 ? yTop - 5 : yTop + h + 13;
          out += `<text class="chart__value" x="${(x + barW / 2).toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle">${esc(formatChartValue(v, spec.unit))}</text>`;
        }
      });
    });
  } else {
    spec.series.forEach((s, si) => {
      const pts = s.values.map((v, i) => [left + slot * (i + 0.5), y(v)] as const);
      const cls = `chart__s${(si % 6) + 1}`;
      out += `<polyline class="${cls} chart__line" points="${pts.map(([px, py]) => `${px.toFixed(1)},${py.toFixed(1)}`).join(' ')}"/>`;
      if (n <= 24) {
        pts.forEach(([px, py], i) => {
          out += `<circle class="${cls}" cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="3.5"><title>${esc(`${s.name} · ${spec.labels[i]}: ${formatChartValue(s.values[i]!, spec.unit)}`)}</title></circle>`;
        });
      }
      // Direct labels at the end of each line instead of a legend lookup.
      if (spec.series.length > 1) {
        const [ex, ey] = pts[pts.length - 1]!;
        out += `<text class="chart__end ${cls}-text" x="${(ex + 8).toFixed(1)}" y="${ey.toFixed(1)}" dy="0.32em">${esc(fit(s.name, right - 12))}</text>`;
      }
    });
  }
  return out;
}

function pie(spec: ChartSpec): string {
  const values = spec.series[0]!.values;
  const total = values.reduce((a, b) => a + b, 0);
  const cx = 170;
  const cy = H / 2;
  const r = 130;
  const hole = 68;
  let angle = -Math.PI / 2;
  let out = '';
  values.forEach((v, i) => {
    const share = v / total;
    const cls = `chart__s${(i % 6) + 1}`;
    const tip = `<title>${esc(`${spec.labels[i]}: ${formatChartValue(v, spec.unit)} (${Math.round(share * 100)}%)`)}</title>`;
    if (share >= 0.9999) {
      // One slice is the whole ring: two circles, since an arc cannot close on itself.
      out += `<circle class="${cls}" cx="${cx}" cy="${cy}" r="${r}">${tip}</circle><circle class="chart__hole" cx="${cx}" cy="${cy}" r="${hole}"/>`;
    } else if (share > 0) {
      const a2 = angle + share * Math.PI * 2;
      const large = share > 0.5 ? 1 : 0;
      const p = (a: number, rr: number): string => `${(cx + rr * Math.cos(a)).toFixed(2)} ${(cy + rr * Math.sin(a)).toFixed(2)}`;
      out += `<path class="${cls} chart__slice" d="M ${p(angle, r)} A ${r} ${r} 0 ${large} 1 ${p(a2, r)} L ${p(a2, hole)} A ${hole} ${hole} 0 ${large} 0 ${p(angle, hole)} Z">${tip}</path>`;
      angle = a2;
    }
  });
  out += `<text class="chart__total" x="${cx}" y="${cy}" dy="0.32em" text-anchor="middle">${esc(formatChartValue(total, spec.unit))}</text>`;
  // The legend is the labels, with the share: a pie with no numbers on it is
  // a mood, not a chart.
  const rows = Math.min(values.length, 10);
  const lineH = Math.min(26, (H - 40) / rows);
  const startY = cy - ((rows - 1) * lineH) / 2;
  values.slice(0, rows).forEach((v, i) => {
    const ly = startY + i * lineH;
    out +=
      `<rect class="chart__s${(i % 6) + 1}" x="340" y="${(ly - 6).toFixed(1)}" width="12" height="12" rx="3"/>` +
      `<text class="chart__legend" x="360" y="${ly.toFixed(1)}" dy="0.32em">${esc(fit(spec.labels[i]!, 170))}</text>` +
      `<text class="chart__pct" x="${W - 16}" y="${ly.toFixed(1)}" dy="0.32em" text-anchor="end">${Math.round((v / total) * 100)}%</text>`;
  });
  return out;
}

function dataTable(spec: ChartSpec): string {
  const head = `<tr><th>${esc(spec.unit ? `(${spec.unit})` : '')}</th>${spec.series.map((s) => `<th>${esc(s.name)}</th>`).join('')}</tr>`;
  const rows = spec.labels
    .map((l, i) => `<tr><th>${esc(l)}</th>${spec.series.map((s) => `<td>${esc(String(s.values[i]))}</td>`).join('')}</tr>`)
    .join('');
  return `<table class="sr-only chart__data"><caption>${esc(spec.title || 'Chart data')}</caption><thead>${head}</thead><tbody>${rows}</tbody></table>`;
}
