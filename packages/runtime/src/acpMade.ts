/**
 * A picture or a video an outside agent's own program made for the person.
 *
 * ChatGPT's and Grok's plans have no address another app may ask for a
 * picture. What they have is a tool of their own that the agent calls in its
 * turn, and until now what it made was lost here: a picture in a tool's result
 * was written down as "(image)" (2026-12-30).
 *
 * MADE, NOT LOOKED AT. An agent's tools return pictures all day: a screenshot
 * it took to check a page, a file it opened. Those are not the work and stay
 * as they were. So only two calls count, by the program and by the name it
 * gives its own tool:
 *
 *   Codex       a call titled "Image generation" (codex-acp 2.9.0), or a
 *               picture saved in the folder Codex keeps those in
 *   Grok Build  image_gen, image_edit, image_to_video, reference_to_video
 *               (1.0.116), whose answer is the path of the file. How that
 *               arrives over ACP hasn't been seen with a real account.
 *
 * WHICH FILES ARE READ. The path is the program's word, and what is read goes
 * into the conversation. So it is read only from that program's own folder,
 * after links are followed, only as a file no bigger than a conversation
 * keeps, and the daemon then checks by its first bytes that it is a picture or
 * a video (server media.ts). Codex's folder also holds its log in; only the
 * folder its pictures go in is read there.
 */

import { readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type * as acp from '@agentclientprotocol/sdk';
import { MAX_ARTIFACT_BYTES } from '@harness/core';

export interface MadeFile {
  data: Uint8Array;
  mediaType: string;
}
export interface MadeByAgent {
  files: MadeFile[];
  prompt: string | null;
}
interface Call {
  title?: string | null;
  name?: string | null;
  content?: acp.ToolCallContent[] | null;
  rawInput?: unknown;
  rawOutput?: unknown;
}

const CODEX_TITLE = 'Image generation';
const GROK_TOOL = /\b(?:image_gen|image_edit|image_to_video|reference_to_video)\b/;
const MEDIA_PATH = /\.(?:png|jpe?g|webp|gif|mp4|webm|mov)$/i;
/** One call makes one, or a few. */
const MAX_FILES = 4;

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Where this program keeps what it makes, or null for a program that makes nothing we know of. */
function folderOf(agentId: string, env: NodeJS.ProcessEnv): string | null {
  const home = env.HOME || env.USERPROFILE || homedir();
  if (agentId === 'codex') return join(env.CODEX_HOME || join(home, '.codex'), 'generated_images');
  if (agentId === 'grok-build') return env.GROK_HOME || join(home, '.grok');
  return null;
}

const localPath = (uri: string): string | null => {
  if (/^file:/i.test(uri)) {
    try {
      return fileURLToPath(uri);
    } catch {
      return null;
    }
  }
  return isAbsolute(uri) ? uri : null;
};

/** The file, when it really is in that folder. */
function readFrom(folder: string, uri: string): Buffer | null {
  const path = localPath(uri);
  if (!path) return null;
  try {
    const root = realpathSync(folder);
    const real = realpathSync(path);
    if (!real.startsWith(root + sep)) return null;
    const stat = statSync(real);
    return stat.isFile() && stat.size > 0 && stat.size <= MAX_ARTIFACT_BYTES ? readFileSync(real) : null;
  } catch {
    return null;
  }
}

const fromBase64 = (data: string): Buffer | null => (data && data.length <= (MAX_ARTIFACT_BYTES * 4) / 3 + 4 ? Buffer.from(data, 'base64') : null);

/** Every path to a picture or a video in what a tool answered, wherever in it. */
function pathsIn(v: unknown, out: Set<string>, depth = 0): void {
  if (depth > 6 || out.size >= MAX_FILES) return;
  if (typeof v === 'string') {
    /* A path alone, or in a sentence or JSON written as text. One with a space in it is only seen alone or in quotes. */
    const found = [v.trim(), ...[...v.matchAll(/"([^"\n]+)"|`([^`\n]+)`|([^\s"'`()<>]+)/g)].map((m) => (m[1] ?? m[2] ?? m[3] ?? '').replace(/[.,;:]+$/, ''))];
    for (const p of found) if (p.length < 4096 && !p.includes('\n') && MEDIA_PATH.test(p) && localPath(p)) out.add(p);
  } else if (Array.isArray(v)) for (const x of v) pathsIn(x, out, depth + 1);
  else for (const x of Object.values(obj(v))) pathsIn(x, out, depth + 1);
}

/** What a finished call of this program's made, or null when it is any other call. */
export function madeByAgent(agentId: string, call: Call, env: NodeJS.ProcessEnv): MadeByAgent | null {
  const folder = folderOf(agentId, env);
  if (!folder) return null;
  const files: MadeFile[] = [];
  const out = obj(call.rawOutput);
  const prompt = str(obj(call.rawInput)['prompt']).trim() || str(out['revisedPrompt']).trim() || null;

  if (agentId === 'codex') {
    const titled = call.title?.trim() === CODEX_TITLE;
    for (const c of call.content ?? []) {
      if (c.type !== 'content' || c.content.type !== 'image' || files.length >= MAX_FILES) continue;
      /* The saved file is the whole picture; what came with the message can be left out or made smaller. */
      const saved = c.content.uri ? readFrom(folder, c.content.uri) : null;
      const data = saved ?? (titled ? fromBase64(c.content.data) : null);
      if (data) files.push({ data, mediaType: c.content.mimeType });
    }
    if (!files.length && titled) {
      const saved = readFrom(folder, str(out['savedPath']));
      if (saved) files.push({ data: saved, mediaType: 'image/png' });
    }
  } else if (GROK_TOOL.test(`${call.name ?? ''} ${call.title ?? ''}`)) {
    const paths = new Set<string>();
    for (const c of call.content ?? []) {
      if (c.type !== 'content') continue;
      if (c.content.type === 'text') pathsIn(c.content.text, paths);
      else if (c.content.type === 'resource_link') pathsIn(c.content.uri, paths);
      else if (c.content.type === 'image' && c.content.uri) pathsIn(c.content.uri, paths);
    }
    pathsIn(call.rawOutput, paths);
    const seen = new Set<string>();
    for (const p of paths) {
      const real = localPath(p)!;
      const data = seen.has(real) ? null : readFrom(folder, p);
      seen.add(real);
      if (data) files.push({ data, mediaType: '' });
    }
    if (!files.length) {
      for (const c of call.content ?? []) {
        const data = c.type === 'content' && c.content.type === 'image' && files.length < MAX_FILES ? fromBase64(c.content.data) : null;
        if (data) files.push({ data, mediaType: '' });
      }
    }
  }
  return files.length ? { files, prompt } : null;
}
