/**
 * Mermaid diagrams, drawn in the app's own colours.
 *
 * Mermaid (MIT) is the largest thing the app loads on demand, so it is only
 * imported the first time a diagram is on screen. `securityLevel: 'strict'`
 * encodes every label and disables click handlers, and the SVG it returns is
 * sanitised again before it is inserted -- Mermaid's own sanitising is good,
 * and this origin does not rely on anybody's being perfect.
 *
 * The theme is read from tokens.css at draw time, so a diagram matches the
 * light or dark theme that is showing (and is redrawn by the caller when the
 * theme changes). No colour is written in this file.
 */

type MermaidApi = (typeof import('mermaid'))['default'];
let api: Promise<MermaidApi> | null = null;
let seq = 0;

function token(name: string, fallback: string): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return /^#[0-9a-f]{3,8}$/i.test(v) ? v : fallback;
}

function themeVariables(): Record<string, string> {
  const text = token('--text', token('--text-muted', ''));
  const muted = token('--text-muted', text);
  const surface = token('--surface', '');
  const raised = token('--surface-raised', surface);
  const active = token('--surface-active', raised);
  const line = token('--border-strong', muted);
  const bg = token('--bg', surface);
  return {
    background: bg,
    primaryColor: raised,
    primaryTextColor: text,
    primaryBorderColor: line,
    secondaryColor: active,
    secondaryTextColor: text,
    secondaryBorderColor: line,
    tertiaryColor: surface,
    tertiaryTextColor: text,
    tertiaryBorderColor: line,
    lineColor: muted,
    textColor: text,
    mainBkg: raised,
    nodeBorder: line,
    clusterBkg: surface,
    clusterBorder: line,
    edgeLabelBackground: surface,
    titleColor: text,
    noteBkgColor: active,
    noteTextColor: text,
    noteBorderColor: line,
    actorBkg: raised,
    actorBorder: line,
    actorTextColor: text,
    signalColor: muted,
    signalTextColor: text,
    labelBoxBkgColor: raised,
    labelBoxBorderColor: line,
    labelTextColor: text,
    pie1: token('--chart-1', muted),
    pie2: token('--chart-2', muted),
    pie3: token('--chart-3', muted),
    pie4: token('--chart-4', muted),
    pie5: token('--chart-5', muted),
    pie6: token('--chart-6', muted),
    pieTitleTextColor: text,
    pieSectionTextColor: bg,
    pieLegendTextColor: text,
    pieStrokeColor: bg,
    git0: token('--chart-1', muted),
    git1: token('--chart-2', muted),
    git2: token('--chart-3', muted),
    git3: token('--chart-4', muted),
  };
}

export async function renderMermaid(source: string): Promise<string> {
  api ??= import('mermaid').then((m) => m.default);
  const mermaid = await api;
  const font = getComputedStyle(document.documentElement).getPropertyValue('--font').trim() || 'sans-serif';
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme: 'base',
    fontFamily: font,
    themeVariables: themeVariables(),
    /* SVG text, not HTML in <foreignObject>: the sanitiser below removes
       foreignObject, and plain SVG text also prints and scales cleanly. */
    htmlLabels: false,
    flowchart: { curve: 'basis' },
  });
  seq += 1;
  const { svg } = await mermaid.render(`lob-mermaid-${seq}`, source);
  const { default: DOMPurify } = await import('dompurify');
  return DOMPurify.sanitize(svg, {
    USE_PROFILES: { svg: true, svgFilters: true },
    ADD_TAGS: ['style'],
    FORBID_TAGS: ['script', 'foreignObject'],
  });
}
