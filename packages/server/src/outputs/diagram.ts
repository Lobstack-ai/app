import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fontFaceCss } from './fonts.js';
import type { Palette } from './toolkit.js';

/**
 * Mermaid diagrams: the source as a .mmd, and -- when a browser is on the
 * machine -- the drawing as .svg and .png.
 *
 * Mermaid is a browser library, so it runs in the headless renderer on a page
 * with nothing else on it (see browser/render.ts). The library itself comes
 * from node_modules and is read from disk once; it is never fetched.
 *
 * Labels are drawn as SVG text rather than HTML (`htmlLabels: false`), so the
 * .svg opens properly in Figma, Illustrator, PowerPoint and Keynote, which do
 * not draw the HTML-in-SVG that Mermaid uses by default.
 */

export const DIAGRAM_KINDS = [
  'graph', 'flowchart', 'sequenceDiagram', 'classDiagram', 'stateDiagram', 'stateDiagram-v2', 'erDiagram',
  'journey', 'gantt', 'pie', 'quadrantChart', 'requirementDiagram', 'gitGraph', 'mindmap', 'timeline',
  'sankey-beta', 'xychart-beta', 'block-beta', 'packet-beta', 'kanban', 'architecture-beta', 'radar-beta',
  'C4Context', 'C4Container', 'C4Component', 'C4Dynamic', 'C4Deployment',
] as const;

export const MAX_DIAGRAM_CHARS = 40_000;

/** Why this is not Mermaid a renderer will accept, or null. Cheap: no browser. */
export function diagramProblem(source: string): string | null {
  if (!source.trim()) return 'The diagram is empty.';
  if (source.length > MAX_DIAGRAM_CHARS) return `The diagram is longer than ${MAX_DIAGRAM_CHARS} characters. Split it into smaller diagrams.`;
  const body = source.replace(/^\s*---[\s\S]*?\n---\s*\n/, '');
  const first = body
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l && !l.startsWith('%%'));
  const keyword = first?.split(/[\s;]/)[0] ?? '';
  if (!(DIAGRAM_KINDS as readonly string[]).includes(keyword)) {
    return (
      `A Mermaid diagram starts with its kind, e.g. "flowchart LR", "sequenceDiagram", "erDiagram", "gantt". ` +
      `This one starts with "${first?.slice(0, 40) ?? ''}".`
    );
  }
  if (/click\s+\S+\s+(call|href)|javascript:/i.test(body)) return 'Diagrams cannot have click actions or links that run code.';
  return null;
}

let cached: string | null = null;

/** The bundled Mermaid library, read once. Null when it is not installed beside the daemon. */
export function mermaidScript(): string | null {
  if (cached) return cached;
  try {
    const require = createRequire(import.meta.url);
    cached = readFileSync(require.resolve('mermaid/dist/mermaid.min.js'), 'utf8');
    return cached;
  } catch {
    return null;
  }
}

export function mermaidConfig(p: Palette, dark: boolean): Record<string, unknown> {
  return {
    theme: 'base',
    htmlLabels: false,
    flowchart: { htmlLabels: false, curve: 'basis', padding: 18, nodeSpacing: 56, rankSpacing: 64 },
    sequence: { useMaxWidth: false, mirrorActors: false },
    fontFamily: 'Geist, ui-sans-serif, system-ui, sans-serif',
    // Softer shapes than Mermaid's defaults: rounded boxes, lighter strokes, a
    // tinted group background. Plain CSS, applied inside the SVG it draws.
    themeCSS:
      '.node rect,.node polygon,.node path{stroke-width:1.5px}.node rect{rx:10px;ry:10px}' +
      `.cluster rect{rx:16px;ry:16px;fill:${p.surface};stroke:${p.line}}` +
      `.cluster-label .nodeLabel,.cluster-label text{font-weight:600;fill:${p.muted}}` +
      '.edgePath .path,.flowchart-link{stroke-width:1.5px}',
    themeVariables: {
      darkMode: dark,
      fontFamily: 'Geist, ui-sans-serif, system-ui, sans-serif',
      fontSize: '16px',
      background: p.bg,
      primaryColor: p.bg,
      primaryTextColor: p.ink,
      primaryBorderColor: p.ink,
      secondaryColor: p.bg,
      secondaryTextColor: p.ink,
      secondaryBorderColor: p.accent,
      tertiaryColor: p.bg,
      tertiaryTextColor: p.ink,
      tertiaryBorderColor: p.line,
      lineColor: p.muted,
      textColor: p.ink,
      mainBkg: p.surface,
      nodeBorder: p.ink,
      clusterBkg: p.bg,
      clusterBorder: p.line,
      edgeLabelBackground: p.bg,
      titleColor: p.ink,
      actorBkg: p.surface,
      actorBorder: p.ink,
      actorTextColor: p.ink,
      signalColor: p.ink,
      signalTextColor: p.ink,
      noteBkgColor: p.bg,
      noteBorderColor: p.accent,
      noteTextColor: p.ink,
      labelBoxBkgColor: p.surface,
      labelBoxBorderColor: p.ink,
      pie1: p.accent,
      pie2: p.accent2,
      pie3: p.muted,
      pie4: p.line,
      pieStrokeColor: p.bg,
      pieOuterStrokeColor: p.line,
      git0: p.accent,
      git1: p.accent2,
      cScale0: p.accent,
      cScale1: p.accent2,
    },
  };
}

/** A standalone SVG: real width and height, the face embedded, a background. */
export function standaloneSvg(svg: string, bg: string): { svg: string; width: number; height: number } {
  const vb = /viewBox="\s*([-\d.]+)[\s,]+([-\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)\s*"/.exec(svg);
  const width = vb ? Math.ceil(Number(vb[3])) : 800;
  const height = vb ? Math.ceil(Number(vb[4])) : 600;
  let out = svg.replace(/<svg\b([^>]*)>/, (_, attrs: string) => {
    const cleaned = attrs
      .replace(/\swidth="[^"]*"/, '')
      .replace(/\sheight="[^"]*"/, '')
      .replace(/\sstyle="[^"]*"/, '');
    return `<svg${cleaned} width="${width}" height="${height}">`;
  });
  const rect = vb ? `<rect x="${vb[1]}" y="${vb[2]}" width="${vb[3]}" height="${vb[4]}" fill="${bg}"/>` : '';
  out = out.replace(/(<svg\b[^>]*>)/, `$1<style>${fontFaceCss()}</style>${rect}`);
  if (!out.startsWith('<?xml')) out = `<?xml version="1.0" encoding="UTF-8"?>\n${out}`;
  return { svg: out, width, height };
}

/** A page that shows the SVG with a margin, for the PNG. */
export function diagramPage(svg: string, width: number, height: number, bg: string): { html: string; width: number; height: number } {
  const pad = 48;
  const inner = svg.replace(/^<\?xml[^>]*>\s*/, '');
  return {
    html: `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:${bg}}body{padding:${pad}px}svg{display:block}</style></head><body>${inner}</body></html>`,
    width: width + pad * 2,
    height: height + pad * 2,
  };
}
