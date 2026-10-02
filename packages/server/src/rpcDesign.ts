/**
 * Designs in the canvas: their size, palette and options, and restoring a
 * version. See core/src/canvas.ts.
 *
 * THE STALE PNG. A design is three files -- the .html, a PNG of each page, a
 * PDF -- and only the .html can be edited. Before this, a person who changed
 * the headline saved a new .html and the PNG beside it went on showing the
 * old headline: the file they would actually post or send was the one that
 * was wrong, and nothing said so. Now every new version of a design's .html
 * made by a person (an edit, a restore, an option picked) re-renders the
 * renderings it has, each as the next version of its own series, so the
 * three stay one deliverable.
 *
 * THE SAVE NEVER WAITS FOR THE RENDER. A cold browser takes seconds, and a
 * Save button that spins for them is worse than a PNG that arrives a moment
 * later. The .html is saved and returned at once; the renderings follow as
 * `artifact.created`, and a rendering that could not be made is said in a
 * `notice` -- the save itself is never undone by it.
 */

import {
  ErrorCodes,
  isEditableText,
  ProtocolError,
  type Artifact,
  type DesignInfo,
  type DesignOption,
  type MethodName,
  type MethodParams,
  type MethodResults,
} from '@harness/core';
import type { Store } from '@harness/store';
import type { Renderer } from '@harness/browser/render';
import { acceptArtifact, mediaTypeFor, storeArtifact } from './artifacts.js';
import { read as readBlob } from './attachments.js';
import type { EventBus } from './bus.js';
import { log } from './logger.js';
import { renderablePage } from './outputs/design.js';
import { parseDesignHtml, presetFor, readDesignMeta, type DesignFileMeta, type DesignMeta, type ExportMeta } from './outputs/designInfo.js';
import { PALETTES, paletteVars } from './outputs/toolkit.js';
import type { RpcDeps } from './rpc.js';

type Handler<M extends MethodName> = (params: MethodParams[M], deps: RpcDeps) => Promise<MethodResults[M]> | MethodResults[M];
type Methods = 'artifact.design' | 'artifact.restore';

/** Of a multi-page design, the most pages rendered as PNGs; the PDF has them all. Same as post_design. */
const MAX_PNG_PAGES = 6;

const extOf = (name: string): string => /\.([a-z0-9]+)$/i.exec(name.trim())?.[1]?.toLowerCase() ?? '';
const stemOf = (name: string): string => name.trim().replace(/\.[a-z0-9]+$/i, '');

function rawMeta(metaJson: string): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(metaJson || '{}');
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? { ...(v as Record<string, unknown>) } : {};
  } catch {
    return {};
  }
}

function htmlText(dir: string, a: Artifact): string | null {
  if (!a.sha256 || !/^html?$/.test(extOf(a.name))) return null;
  return readBlob(dir, a.sha256)?.toString('utf8') ?? null;
}

/* ------------------------------------------------------------------ */
/* Which files are one design                                          */
/* ------------------------------------------------------------------ */

/**
 * The `.html` a design file belongs to: itself, or for one of its PNGs or its
 * PDF, the page that was rendered. Recorded on renderings made here
 * (`source`); for post_design's own, the same run's page of the same name --
 * and of a set of options, the option with the same place in the set.
 */
export function designSource(store: Store, a: Artifact): Artifact | null {
  const x = extOf(a.name);
  if (x === 'html' || x === 'htm') return a;
  if (x !== 'png' && x !== 'pdf') return null;
  const meta = readDesignMeta(a.metaJson);
  if (meta?.source) {
    const s = store.artifacts.get(meta.source);
    if (s) return s;
  }
  const stem = stemOf(a.name).toLowerCase();
  /* `poster-2.png` is page 2 of poster.html -- unless the design really is called "poster-2". */
  const stems = x === 'png' ? [stem, stem.replace(/-\d+$/, '')] : [stem];
  const inRun = store.artifacts.listByRun(a.runId);
  for (const s of stems) {
    const pages = inRun.filter((c) => c.name.trim().toLowerCase() === `${s}.html`);
    if (!pages.length) continue;
    if (meta?.option) {
      const twin = pages.find((c) => {
        const o = readDesignMeta(c.metaJson)?.option;
        return o?.group === meta.option!.group && o.index === meta.option!.index;
      });
      if (twin) return twin;
    }
    const before = pages.filter((c) => c.createdAt <= a.createdAt);
    return (before.length ? before : pages).at(-1)!;
  }
  return null;
}

/**
 * A design's existing PNGs and PDF, newest of each name, from every run its
 * versions came from -- the series a fresh rendering of each name should
 * join. Matched by name, the rule post_design names them by.
 */
function renderingsOf(store: Store, html: Artifact): Artifact[] {
  const stem = stemOf(html.name).toLowerCase();
  const esc = stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const named = new RegExp(`^${esc}(?:-\\d+)?\\.png$|^${esc}\\.pdf$`, 'i');
  const runs = new Set(store.artifacts.versions(html.id).map((v) => v.runId));
  const newest = new Map<string, Artifact>();
  for (const runId of runs) {
    for (const c of store.artifacts.listByRun(runId)) {
      if (!named.test(c.name.trim())) continue;
      const key = c.name.trim().toLowerCase();
      const held = newest.get(key);
      if (!held || (c.version ?? 1) > (held.version ?? 1) || ((c.version ?? 1) === (held.version ?? 1) && c.createdAt >= held.createdAt)) {
        newest.set(key, c);
      }
    }
  }
  return [...newest.values()];
}

/* ------------------------------------------------------------------ */
/* Options                                                             */
/* ------------------------------------------------------------------ */

/**
 * Which set of options this version is one of, or came from. Walks down from
 * this version: an option is its own set; a restore of an option (the pick)
 * belongs to that set; a person's edit belongs to whatever it was an edit of;
 * a fresh post by the bot starts over, with no options.
 */
function optionGroupOf(store: Store, html: Artifact, versions: Artifact[]): string | null {
  const at = html.version ?? 1;
  for (const v of versions) {
    if ((v.version ?? 1) > at) continue;
    const meta = readDesignMeta(v.metaJson);
    if (meta?.option) return meta.option.group;
    if (meta?.restoredFrom) {
      const from = store.artifacts.get(meta.restoredFrom);
      const group = from ? readDesignMeta(from.metaJson)?.option?.group : undefined;
      if (group) return group;
    }
    if (v.author !== 'person') return null;
  }
  return null;
}

function optionsOf(store: Store, html: Artifact): DesignOption[] {
  const versions = store.artifacts.versions(html.id);
  const group = optionGroupOf(store, html, versions);
  if (!group) return [];
  const set: Array<{ v: Artifact; label: string; index: number }> = [];
  for (const v of versions) {
    const o = readDesignMeta(v.metaJson)?.option;
    if (o?.group === group) set.push({ v, label: o.label, index: o.index });
  }
  set.sort((a, b) => a.index - b.index);
  return set.map(({ v, label, index }) => {
    const preview = store.artifacts.listByRun(v.runId).find((c) => {
      if (extOf(c.name) !== 'png') return false;
      const m = readDesignMeta(c.metaJson);
      return m?.option?.group === group && m.option.index === index && (m.export?.page ?? 1) === 1;
    });
    return { artifactId: v.id, label, version: v.version ?? 1, sha256: v.sha256, previewSha256: preview?.sha256 || null };
  });
}

/* ------------------------------------------------------------------ */
/* artifact.design                                                     */
/* ------------------------------------------------------------------ */

export function designInfo(store: Store, dir: string, a: Artifact): DesignInfo | null {
  const html = designSource(store, a);
  if (!html && !readDesignMeta(a.metaJson)) return null;
  const meta = readDesignMeta((html ?? a).metaJson) ?? readDesignMeta(a.metaJson);
  const text = html ? htmlText(dir, html) : null;
  const parsed = text ? parseDesignHtml(text) : null;
  const options = html ? optionsOf(store, html) : [];
  if (parsed) {
    return {
      width: parsed.width,
      height: parsed.height,
      preset: parsed.preset,
      pages: parsed.pages,
      palette: parsed.palette,
      paletteName: meta?.design.palette ?? parsed.paletteName,
      fonts: parsed.fonts,
      options,
    };
  }
  if (!meta) return null;
  /* No page to read -- a PNG posted without its .html -- so what was recorded when it was made. */
  const named = meta.design.palette ? PALETTES[meta.design.palette] : undefined;
  return {
    width: meta.design.width,
    height: meta.design.height,
    preset: meta.design.preset ?? presetFor(meta.design.width, meta.design.height),
    pages: meta.design.pages,
    palette: named
      ? paletteVars(named)
          .split(';')
          .filter(Boolean)
          .map((d) => {
            const [name, value] = d.split(':');
            return { name: name!, value: value! };
          })
      : [],
    paletteName: meta.design.palette,
    fonts: [],
    options,
  };
}

/**
 * The design meta a new version of a design's .html carries: what it was
 * made as, with what the page now says about its size. Null when the text is
 * not a design, which is how a person's edit of any other .html is left alone.
 */
export function editedDesignMeta(base: Artifact, text: string): { design: DesignMeta } | null {
  if (!/^html?$/.test(extOf(base.name))) return null;
  const parsed = parseDesignHtml(text);
  if (!parsed) return null;
  const was = readDesignMeta(base.metaJson)?.design;
  return {
    design: {
      width: parsed.width,
      height: parsed.height,
      preset: parsed.preset,
      palette: was?.palette ?? parsed.paletteName,
      pages: parsed.pages,
      formats: was?.formats ?? [],
    },
  };
}

/* ------------------------------------------------------------------ */
/* Re-rendering after a person's version                               */
/* ------------------------------------------------------------------ */

export interface RenderContext {
  store: Store;
  bus: EventBus;
  /** The workspace directory the blobs go in. */
  dir: string;
  renderer: Renderer | null | undefined;
}

export interface RerenderOutcome {
  made: Artifact[];
  /** What could not be made, and why, in words. */
  failed: Array<{ what: 'PNG' | 'PDF'; why: string }>;
  /** Why nothing was attempted: not a design, no renderings to update, no renderer, or a newer version arrived. */
  skipped: 'not-a-design' | 'nothing-to-render' | 'no-renderer' | 'stale' | null;
}

const pending = new Set<Promise<unknown>>();

/** Resolves when every re-render started so far has finished. For tests, and for a shutdown that wants to wait. */
export async function designRendersSettled(): Promise<void> {
  while (pending.size) await Promise.allSettled([...pending]);
}

/**
 * Re-render a design's PNG and PDF from this version of its .html, in the
 * background. Everything it needs is captured NOW: `deps.store` and
 * `deps.workspaceDir` follow the workspace on screen, and a person who
 * switches workspace while a PNG renders must not have it written into the
 * other one.
 */
export function rerenderInBackground(deps: RpcDeps, html: Artifact, text: string): void {
  const ctx: RenderContext = { store: deps.store, bus: deps.bus, dir: deps.workspaceDir, renderer: deps.renderer ?? null };
  const job: Promise<unknown> = rerenderDesign(ctx, html, text)
    .catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      log().error('design', 'rendering a saved design failed', { artifactId: html.id, error: message });
      ctx.bus.emit('notice', { level: 'warn', message: `Saved ${html.name}, but its PNG and PDF could not be updated (${message}).` });
    })
    .finally(() => pending.delete(job));
  pending.add(job);
}

export async function rerenderDesign(ctx: RenderContext, html: Artifact, text: string): Promise<RerenderOutcome> {
  const parsed = parseDesignHtml(text);
  if (!parsed) return { made: [], failed: [], skipped: 'not-a-design' };
  const meta = readDesignMeta(html.metaJson);
  const existing = renderingsOf(ctx.store, html);
  /* What it was asked to be, and what it already has: a legacy design has no
     meta, and a rendering that exists is one somebody may already have sent. */
  const want = new Set<string>([...(meta?.design.formats ?? []), ...existing.map((e) => extOf(e.name))].filter((f) => f === 'png' || f === 'pdf'));
  if (want.size === 0) return { made: [], failed: [], skipped: 'nothing-to-render' };
  const what = want.size === 2 ? 'PNG and PDF' : want.has('png') ? 'PNG' : 'PDF';
  const isNewest = (): boolean => ctx.store.artifacts.versions(html.id)[0]?.id === html.id;
  if (!isNewest()) return { made: [], failed: [], skipped: 'stale' };
  if (!ctx.renderer) {
    ctx.bus.emit('notice', {
      level: 'warn',
      message: `Saved ${html.name}. Its ${what} still show${want.size === 2 ? '' : 's'} the earlier version: this app has no renderer here.`,
    });
    return { made: [], failed: [], skipped: 'no-renderer' };
  }

  const doc = renderablePage(text);
  const stem = stemOf(html.name);
  const scale = parsed.width >= 1600 ? 1 : 2;
  const files: Array<{ name: string; data: Buffer; export: ExportMeta }> = [];
  const failed: RerenderOutcome['failed'] = [];
  const reason = (r: { reason: 'no-browser' | 'failed'; error: string }): string =>
    r.reason === 'no-browser' ? 'it needs Google Chrome, Microsoft Edge or Chromium on this computer' : r.error;
  if (want.has('png')) {
    const shown = Math.min(parsed.pages, MAX_PNG_PAGES);
    const r = await ctx.renderer.pngPages(doc, { width: parsed.width, height: parsed.height, scale, pages: shown });
    if (r.ok) r.value.forEach((data, i) => files.push({ name: shown > 1 ? `${stem}-${i + 1}.png` : `${stem}.png`, data, export: { format: 'png', page: i + 1 } }));
    else failed.push({ what: 'PNG', why: reason(r) });
  }
  if (want.has('pdf')) {
    const r = await ctx.renderer.pdf(doc);
    if (r.ok) files.push({ name: `${stem}.pdf`, data: r.value, export: { format: 'pdf', page: null } });
    else failed.push({ what: 'PDF', why: reason(r) });
  }

  /* A newer version arrived while this one rendered; its own render is the one that counts. */
  if (!isNewest()) return { made: [], failed, skipped: 'stale' };

  const design: DesignMeta = {
    width: parsed.width,
    height: parsed.height,
    preset: parsed.preset,
    palette: meta?.design.palette ?? parsed.paletteName,
    pages: parsed.pages,
    formats: meta?.design.formats.length ? meta.design.formats : ['html', ...[...want].filter((f): f is 'png' | 'pdf' => f === 'png' || f === 'pdf')],
  };
  const made: Artifact[] = [];
  for (const f of files) {
    const accepted = acceptArtifact({ name: f.name, mediaType: mediaTypeFor(f.name), data: f.data });
    /* Bytes, then the row; see Orchestrator.publishArtifact. */
    storeArtifact(ctx.dir, accepted);
    const prior = existing.find((e) => e.name.trim().toLowerCase() === accepted.name.toLowerCase());
    const fileMeta: DesignFileMeta = { design, export: f.export, source: html.id };
    const artifact = ctx.store.artifacts.create({
      /* Beside the .html it was made from, so the library folds them into one row. */
      runId: html.runId,
      messageId: null,
      kind: 'file',
      title: prior?.title ?? '',
      name: accepted.name,
      mediaType: accepted.mediaType,
      bytes: accepted.bytes,
      sha256: accepted.sha256,
      seriesId: prior ? (prior.seriesId ?? prior.id) : null,
      author: html.author ?? 'person',
      meta: { ...fileMeta },
    });
    ctx.bus.emit('artifact.created', { artifact });
    made.push(artifact);
  }
  if (failed.length) {
    log().warn('design', 'a saved design could not be rendered', { artifactId: html.id, failed });
    const which = failed.map((f) => f.what).join(' and ');
    const why = [...new Set(failed.map((f) => f.why))].join('; ');
    ctx.bus.emit('notice', {
      level: 'warn',
      message: `Saved ${html.name}, but its ${which} could not be updated: ${why}. ${failed.length > 1 ? 'They still show' : 'It still shows'} the earlier version.`,
    });
  }
  return { made, failed, skipped: null };
}

/* ------------------------------------------------------------------ */
/* Handlers                                                            */
/* ------------------------------------------------------------------ */

function require(deps: RpcDeps, id: unknown): Artifact {
  const artifact = typeof id === 'string' ? deps.store.artifacts.get(id) : undefined;
  if (!artifact) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That file no longer exists.');
  return artifact;
}

export const designHandlers: { [M in Methods]: Handler<M> } = {
  'artifact.design': (p, deps) => designInfo(deps.store, deps.workspaceDir, require(deps, p.artifactId)),

  /*
   * Going back, without losing anything: the old version's exact bytes become
   * the newest version, and every version after it stays where it was. Works
   * for any file -- a PNG or a .docx is restored as surely as a Markdown page
   * -- and for a design's .html the renderings follow it (D1). Picking one of
   * a set of options is this call on that option.
   */
  'artifact.restore': (p, deps) => {
    const source = require(deps, p.artifactId);
    const run = deps.store.runs.get(source.runId);
    if (!run) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'The conversation that file came from no longer exists.');
    const newest = deps.store.artifacts.versions(source.id)[0] ?? source;
    if (newest.id === source.id) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'This is already the newest version.');
    if (!source.sha256) throw new ProtocolError(ErrorCodes.BAD_REQUEST, `${source.name || 'That version'} has no saved content to bring back.`);
    const dir = deps.workspaceDir;
    const data = readBlob(dir, source.sha256);
    if (!data) {
      throw new ProtocolError(ErrorCodes.CONFLICT, `The content of version ${source.version ?? 1} of ${source.name} is no longer on this computer.`);
    }

    /* What the version was, and that it was brought back. Not still "an
       option": the pick is the design now, and the set stays as it was. */
    const meta = rawMeta(source.metaJson);
    const option = readDesignMeta(source.metaJson)?.option;
    delete meta.option;
    meta.restoredFrom = source.id;
    const artifact = deps.store.artifacts.create({
      /* The run that made this version, so it sits with its renderings; see saveVersion. */
      runId: source.runId,
      messageId: null,
      kind: source.kind,
      title: source.title,
      uri: source.uri,
      name: source.name,
      mediaType: source.mediaType,
      bytes: source.bytes,
      sha256: source.sha256,
      seriesId: source.seriesId ?? source.id,
      author: 'person',
      meta,
    });
    deps.bus.emit('artifact.created', { artifact });

    /*
     * Taste. Picking one of several options is the person saying which way
     * they like it; going back to an earlier text is an edit of the newest
     * one, as surely as typing it. A binary file going back says nothing a
     * detector can read.
     */
    const text = isEditableText(source.mediaType, source.name) ? data.toString('utf8') : null;
    if (option) {
      deps.taste?.record({
        kind: 'accept',
        botId: run.botId,
        artifactId: artifact.id,
        text: `Picked “${option.label}” of ${option.of || 'several'} options for ${source.name}.`,
      });
    } else if (text !== null && isEditableText(newest.mediaType, newest.name)) {
      const before = newest.sha256 ? readBlob(dir, newest.sha256)?.toString('utf8') : undefined;
      if (before !== undefined && before !== text) {
        deps.taste?.record({ kind: 'edit', botId: run.botId, artifactId: artifact.id, before, after: text });
      }
    }

    if (text !== null && parseDesignHtml(text) && /^html?$/.test(extOf(source.name))) rerenderInBackground(deps, artifact, text);
    return artifact;
  },
};
