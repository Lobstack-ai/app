import {
  MAX_MEDIA_PER_RESULT,
  MediaRefused,
  acceptMediaBytes,
  downloadMedia,
  findMedia,
  mediaFileName,
  nameFromUrl,
  titleFromPrompt,
  type DownloadOptions,
  type MediaCandidate,
  type Sniffed,
} from './media.js';
import { createHash } from 'node:crypto';

/*
 * The half of media capture that knows about a run: what was already saved,
 * what to call a file, and what the model is told. `media.ts` is the half
 * that knows about bytes and the network.
 */

/** What one run remembers between its connector calls. */
export interface CaptureMemory {
  /** URL -> the name it was saved under, so the same link in a status call and a gallery call is one file. */
  saved: Map<string, string>;
  /** The last prompt a call on each connector was given: a status call's result rarely repeats it. */
  prompts: Map<string, string>;
}

export function captureMemory(): CaptureMemory {
  return { saved: new Map(), prompts: new Map() };
}

export interface CaptureFile {
  name: string;
  title: string;
  mediaType: string;
  data: Buffer;
  meta: Record<string, unknown>;
}

export interface CaptureDeps {
  memory: CaptureMemory;
  /** Put a file in the thread, as `post_file` would. */
  publish: (file: CaptureFile) => Promise<{ ok: true; name: string } | { ok: false; error: string }>;
  download?: DownloadOptions;
}

export interface CaptureInput {
  server: string;
  tool: string;
  args: unknown;
  /** The raw result: MCP blocks and structuredContent, or text. */
  result: unknown;
}

function promptOf(args: unknown): string | null {
  if (!args || typeof args !== 'object') return null;
  const a = args as Record<string, unknown>;
  for (const key of ['prompt', 'text_prompt', 'description', 'text']) {
    const v = a[key];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return null;
}

const KIND_WORD: Record<Sniffed['kind'], string> = { image: 'image', video: 'video', audio: 'audio' };

/**
 * Look for media in one connector result, bring each into the thread, and
 * return what the model should be told -- or null when there was nothing.
 *
 * Never throws: like the call it follows, a failure here is a line of text,
 * and the run carries on. A guessed address (a field called `url` that turns
 * out to be a web page) fails quietly; a file that plainly was media and
 * could not be brought in is reported, with the reason, and the link stands.
 */
export async function captureMedia(input: CaptureInput, deps: CaptureDeps): Promise<string | null> {
  const asked = promptOf(input.args);
  if (asked) deps.memory.prompts.set(input.server, asked);

  let candidates: MediaCandidate[];
  try {
    candidates = findMedia(input.result);
  } catch {
    return null;
  }
  if (!candidates.length) return null;

  const lines: string[] = [];
  const extra = candidates.length - MAX_MEDIA_PER_RESULT;
  candidates = candidates.slice(0, MAX_MEDIA_PER_RESULT);

  /* Fetched together -- one slow video should not hold up three pictures -- and posted in order. */
  const fetched = await Promise.all(
    candidates.map(async (c): Promise<{ c: MediaCandidate; data?: Buffer; sniffed?: Sniffed; error?: string; quiet?: boolean; already?: string }> => {
      if (c.from === 'url') {
        const already = deps.memory.saved.get(c.url);
        if (already) return { c, already };
        try {
          const got = await downloadMedia(c.url, c.confirmed, deps.download);
          return { c, data: got.data, sniffed: got.sniffed };
        } catch (err) {
          const why = err instanceof MediaRefused ? err.message : 'it could not be fetched';
          return { c, error: why, quiet: !c.confirmed };
        }
      }
      try {
        return { c, data: c.data, sniffed: acceptMediaBytes(c.data) };
      } catch (err) {
        return { c, error: err instanceof Error ? err.message : String(err), quiet: false };
      }
    }),
  );

  for (const f of fetched) {
    const where = f.c.from === 'url' ? f.c.url : f.c.label;
    if (f.already) {
      lines.push(`- "${f.already}" is already in the conversation (from ${where}).`);
      continue;
    }
    if (f.error || !f.data || !f.sniffed) {
      if (!f.quiet) lines.push(`- Could not bring ${where} into the conversation: ${f.error ?? 'nothing came back'}.${f.c.from === 'url' ? ' The link still works.' : ''}`);
      continue;
    }
    const sha = createHash('sha256').update(f.data).digest('hex');
    const named = f.c.prompt ?? asked ?? deps.memory.prompts.get(input.server) ?? (f.c.from === 'url' ? nameFromUrl(f.c.url) : null);
    const title = named ? titleFromPrompt(named) : `${input.server} ${KIND_WORD[f.sniffed.kind]}`;
    const name = mediaFileName(title, sha, f.sniffed.ext);
    const meta: Record<string, unknown> = {
      source: 'connector',
      connector: input.server,
      tool: input.tool,
      ...(f.c.from === 'url' ? { sourceUrl: f.c.url } : {}),
      ...(named ? { prompt: named.slice(0, 2000) } : {}),
    };
    const out = await deps.publish({ name, title, mediaType: f.sniffed.mediaType, data: f.data, meta });
    if (!out.ok) {
      lines.push(`- Could not bring ${where} into the conversation: ${out.error}${f.c.from === 'url' ? ' The link still works.' : ''}`);
      continue;
    }
    if (f.c.from === 'url') deps.memory.saved.set(f.c.url, out.name);
    lines.push(`- Saved and shown to the person: "${out.name}" (${KIND_WORD[f.sniffed.kind]}${f.c.from === 'url' ? ` from ${f.c.url}` : ''}).`);
  }
  if (extra > 0) lines.push(`- ${extra} more ${extra === 1 ? 'file was' : 'files were'} in the result and not brought in: at most ${MAX_MEDIA_PER_RESULT} per call.`);
  if (!lines.length) return null;

  const savedAny = lines.some((l) => l.startsWith('- Saved') || l.includes('already in the conversation'));
  return [
    'Media in this result, handled by Lobstack:',
    ...lines,
    ...(savedAny
      ? [
          'The person can already see each saved file in the conversation and the canvas. Refer to it by its name. ' +
            'Do not redraw, trace or recreate it (no hand-written SVG stand-ins), and describe it only as what this tool returned.',
        ]
      : []),
  ].join('\n');
}
