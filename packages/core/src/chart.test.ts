import { describe, expect, it } from 'vitest';
import { chartSvg, formatChartValue, niceTicks, parseChart } from './chart.js';
import { parseMarkdown } from './markdown.js';

const BAR = `type: bar
title: Revenue by region
labels: EMEA, APAC, AMER
series: 2025 = 1.2, 0.4, 2.1
series: 2026 = 1.5, 0.6, 2.4
unit: $m`;

describe('parseChart', () => {
  it('reads the documented syntax', () => {
    expect(parseChart(BAR)).toEqual({
      type: 'bar',
      title: 'Revenue by region',
      labels: ['EMEA', 'APAC', 'AMER'],
      series: [
        { name: '2025', values: [1.2, 0.4, 2.1] },
        { name: '2026', values: [1.5, 0.6, 2.4] },
      ],
      unit: '$m',
    });
  });

  it('names an unnamed series and numbers unlabelled points', () => {
    const c = parseChart('type: line\nseries: 3, 4, 5');
    expect(c?.series[0]?.name).toBe('Series 1');
    expect(c?.labels).toEqual(['1', '2', '3']);
  });

  /*
   * A chart that silently pads or drops a number is a chart that lies, so a
   * mismatch is not drawn at all -- the fence falls back to code, where the
   * bot's text is still visible and fixable.
   */
  it('refuses what it cannot draw honestly', () => {
    expect(parseChart('type: bar\nlabels: a, b, c\nseries: 1, 2')).toBeNull();
    expect(parseChart('type: bar\nlabels: a, b\nseries: 1, lots')).toBeNull();
    expect(parseChart('type: radar\nseries: 1, 2')).toBeNull();
    expect(parseChart('labels: a\nseries: 1')).toBeNull();
    expect(parseChart('type: pie\nlabels: a, b\nseries: x = 1, 2\nseries: y = 3, 4')).toBeNull();
    expect(parseChart('type: pie\nlabels: a, b\nseries: -1, 2')).toBeNull();
    expect(parseChart('type: bar\nthis is prose')).toBeNull();
  });

  it('accepts currency and percent signs on values', () => {
    expect(parseChart('type: bar\nlabels: a, b\nseries: $1.5, 20%')?.series[0]?.values).toEqual([1.5, 20]);
  });
});

describe('a chart fence in Markdown', () => {
  it('becomes a chart block', () => {
    const [b] = parseMarkdown('```chart\n' + BAR + '\n```');
    expect(b?.type).toBe('chart');
  });

  it('stays a code block when it does not parse', () => {
    const [b] = parseMarkdown('```chart\ntype: bar\nlabels: a, b\nseries: 1\n```');
    expect(b).toEqual({ type: 'code', lang: 'chart', text: 'type: bar\nlabels: a, b\nseries: 1' });
  });
});

describe('chartSvg', () => {
  it('draws one bar per value and a data table for screen readers', () => {
    const svg = chartSvg(parseChart(BAR)!);
    expect(svg.match(/<rect class="chart__s[12]" x=/g)?.length).toBe(6 + 2); // bars + legend swatches
    expect(svg).toContain('<table class="sr-only chart__data">');
    expect(svg).toContain('role="img"');
  });

  it('escapes every piece of text it was given', () => {
    const svg = chartSvg(parseChart('type: pie\ntitle: <script>x</script>\nlabels: <b>, "q"\nseries: 1, 2')!);
    expect(svg).not.toContain('<script>');
    expect(svg).not.toContain('<b>');
    expect(svg).toContain('&lt;script&gt;');
  });

  it('draws lines and pies', () => {
    expect(chartSvg(parseChart('type: line\nlabels: a, b, c\nseries: x = 1, 3, 2\nseries: y = 2, 2, 4')!)).toContain('<polyline');
    expect(chartSvg(parseChart('type: pie\nlabels: a, b\nseries: 1, 3')!)).toContain('75%');
  });
});

describe('numbers', () => {
  it('picks round ticks that include zero', () => {
    expect(niceTicks(0.4, 2.4)).toEqual([0, 1, 2, 3]);
    expect(niceTicks(0, 87)).toEqual([0, 25, 50, 75, 100]);
    expect(niceTicks(-3, 7)[0]).toBeLessThanOrEqual(-3);
  });

  it('formats with the unit where a reader expects it', () => {
    expect(formatChartValue(1.5, '$m')).toBe('$1.5m');
    expect(formatChartValue(12, '%')).toBe('12%');
    expect(formatChartValue(12000, 'users')).toBe('12k users');
  });
});
