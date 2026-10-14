/**
 * The canvas's protocol (E5): one artifact with its versions, a person's edit
 * as the next version, "Ask for a Change" on a selection, and Compare.
 *
 * Every version is a row of its own in `artifact` with the same `series_id`
 * (migration 33), so nothing here rewrites a file: an edit adds a version, and
 * the earlier ones stay exactly as they were, which is what makes Compare and
 * going back possible at all.
 */

import {
  ErrorCodes,
  isEditableText,
  ProtocolError,
  revisionPrompt,
  type Artifact,
  type ArtifactDetail,
  type MethodName,
  type MethodParams,
  type MethodResults,
} from '@harness/core';
import { acceptArtifact, ArtifactRefused, storeArtifact } from './artifacts.js';
import { read as readBlob } from './attachments.js';
import { editedDesignMeta, rerenderInBackground } from './rpcDesign.js';
import { unifiedDiff } from '@harness/core';
import { downloadMedia, hasMediaExtension, isHttpUrl, MediaRefused, nameFromUrl } from './media.js';
import type { RpcDeps } from './rpc.js';

type Handler<M extends MethodName> = (params: MethodParams[M], deps: RpcDeps) => Promise<MethodResults[M]> | MethodResults[M];

type Methods = 'artifact.get' | 'artifact.saveVersion' | 'artifact.requestChange' | 'artifact.compare' | 'media.preview';

/** The longest instruction a person can send with a change; a message, not a document. */
const MAX_INSTRUCTION = 4000;

function require(deps: RpcDeps, id: unknown): Artifact {
  const artifact = typeof id === 'string' ? deps.store.artifacts.get(id) : undefined;
  if (!artifact) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That file no longer exists.');
  return artifact;
}

function where(deps: RpcDeps, artifact: Artifact): { botId: string; threadId: string } {
  const run = deps.store.runs.get(artifact.runId);
  if (!run) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'The conversation that file came from no longer exists.');
  return { botId: run.botId, threadId: run.threadId };
}

/** The file's words, or null when it is not text or its bytes are gone. */
function textOf(deps: RpcDeps, artifact: Artifact): string | null {
  if (!isEditableText(artifact.mediaType, artifact.name)) return null;
  const data = artifact.sha256 ? readBlob(deps.workspaceDir, artifact.sha256) : null;
  return data ? data.toString('utf8') : null;
}

function sameSeries(a: Artifact, b: Artifact): boolean {
  return (a.seriesId ?? a.id) === (b.seriesId ?? b.id);
}

export const artifactHandlers: { [M in Methods]: Handler<M> } = {
  'artifact.get': (p, deps): ArtifactDetail => {
    const artifact = require(deps, p.artifactId);
    const { botId, threadId } = where(deps, artifact);
    return {
      artifact,
      botId,
      threadId,
      threadTitle: deps.store.threads.get(threadId)?.title ?? '',
      versions: deps.store.artifacts.versions(artifact.id),
    };
  },

  'artifact.saveVersion': (p, deps) => {
    const base = require(deps, p.artifactId);
    if (!isEditableText(base.mediaType, base.name)) {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, `${base.name} cannot be edited as text here. Ask for a change instead.`);
    }
    const text = typeof p.text === 'string' ? p.text : '';
    if (!text.trim()) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'An empty file is not a version. Undo the edit instead.');
    if (textOf(deps, base) === text) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'Nothing has changed.');
    let accepted;
    try {
      accepted = acceptArtifact({ name: base.name, mediaType: base.mediaType, data: Buffer.from(text, 'utf8') });
    } catch (err) {
      if (err instanceof ArtifactRefused) throw new ProtocolError(ErrorCodes.BAD_REQUEST, err.message);
      throw err;
    }
    /* A design's edit keeps what it was made as (rpcDesign.ts). */
    const design = editedDesignMeta(base, text);
    /* Bytes, then the row; see Orchestrator.publishArtifact. */
    storeArtifact(deps.workspaceDir, accepted);
    const artifact = deps.store.artifacts.create({
      /*
       * The run that made the series, so the version is found where its
       * siblings are (Library, the thread's files, the bot's own re-post
       * joining after it) -- and no message, so it is not a second chip on
       * the bot's reply that nobody posted there.
       */
      runId: base.runId,
      messageId: null,
      kind: base.kind,
      title: base.title,
      name: accepted.name,
      mediaType: accepted.mediaType,
      bytes: accepted.bytes,
      sha256: accepted.sha256,
      seriesId: base.seriesId ?? base.id,
      author: 'person',
      ...(design ? { meta: design } : {}),
    });
    deps.bus.emit('artifact.created', { artifact });
    /* The edit, before and after: the strongest signal taste has (E7). */
    deps.taste?.record({ kind: 'edit', botId: where(deps, base).botId, artifactId: artifact.id, before: textOf(deps, base) ?? '', after: text });
    /* A design's PNG and PDF, made again from what was saved -- after it is
       saved and without waiting: a failed render never loses the edit. */
    if (design) rerenderInBackground(deps, artifact, text);
    return artifact;
  },

  'artifact.requestChange': async (p, deps) => {
    const base = require(deps, p.artifactId);
    const instruction = String(p.instruction ?? '').trim();
    if (!instruction) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'Say what should change.');
    if (instruction.length > MAX_INSTRUCTION) {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, `That is longer than ${MAX_INSTRUCTION.toLocaleString('en-US')} characters. Say it shorter.`);
    }
    const { botId, threadId } = where(deps, base);
    const bot = deps.store.bots.get(botId);
    if (!bot || bot.archived) throw new ProtocolError(ErrorCodes.CONFLICT, 'The agent that made this is no longer available.');
    const selection = typeof p.selection === 'string' ? p.selection.trim().slice(0, 4000) : '';

    /* What the person sees in the conversation: short, with the passage quoted. */
    const quoted = selection
      ? `${selection.length > 280 ? `${selection.slice(0, 280)}…` : selection}`.split('\n').map((l) => `> ${l}`).join('\n') + '\n\n'
      : '';
    const body = `${quoted}**Change to \`${base.name}\`:** ${instruction}`;
    const message = deps.store.messages.create({
      threadId,
      authorKind: 'human',
      authorId: 'user',
      bodyMd: body,
      triggerDepth: 0,
    });
    deps.bus.emit('message.created', { message, attachments: [] });
    deps.store.threads.touch(threadId);

    const { runId } = await deps.orchestrator.startRun({
      threadId,
      botId,
      prompt: body,
      promptForModel: revisionPrompt({
        name: base.name,
        title: base.title,
        instruction,
        ...(selection ? { selection } : {}),
        text: textOf(deps, base),
        version: base.version ?? 1,
      }),
      trigger: { messageId: message.id, depth: 0 },
      startedBy: deps.caller?.name ?? null,
    });
    return { messageId: message.id, runId, botId };
  },

  'artifact.compare': (p, deps) => {
    const from = require(deps, p.fromId);
    const to = require(deps, p.toId);
    if (!sameSeries(from, to)) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'Those are two different files, not two versions of one.');
    const before = textOf(deps, from);
    const after = textOf(deps, to);
    if (before === null || after === null) {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, `Versions of ${to.name} cannot be compared as text.`);
    }
    const diff = unifiedDiff({ path: to.name, before, after });
    return { diff, from, to, identical: diff === '' };
  },

  /*
   * A media link clicked in a message, previewed in the canvas. Fetched here
   * rather than by the window: the window's CSP loads nothing remote (rightly),
   * and the daemon's fetch has the private-address guard a webview does not.
   */
  'media.preview': async (p, deps) => {
    const url = typeof p.url === 'string' ? p.url.trim() : '';
    if (!isHttpUrl(url)) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'Only http and https links can be previewed.');
    let got;
    try {
      got = await downloadMedia(url, hasMediaExtension(url), deps.mediaDownload);
    } catch (err) {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, `That link could not be shown here: ${err instanceof MediaRefused ? err.message : 'it could not be fetched'}.`);
    }
    const base = nameFromUrl(url) ?? 'preview';
    let accepted;
    try {
      accepted = acceptArtifact({ name: `${base}.${got.sniffed.ext}`, mediaType: got.sniffed.mediaType, data: got.data });
      storeArtifact(deps.workspaceDir, accepted);
    } catch (err) {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, err instanceof ArtifactRefused ? err.message : 'It could not be kept for the preview.');
    }
    return { url, sha256: accepted.sha256, mediaType: accepted.mediaType, name: accepted.name, bytes: accepted.bytes };
  },
};
