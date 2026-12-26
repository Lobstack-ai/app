import { useEffect, useState } from 'react';
import type { Artifact, Attachment } from '@harness/core';
import { fileKind, type FileKind } from '../../views/libraryKinds.js';
import { artifactTarget, type ViewerTarget } from '../../components/ArtifactViewer.js';
import { loadAttachmentUrl } from '../../lib/attachmentUrl.js';
import { formatBytes } from '../../lib/format.js';
import { G, p } from '../p.js';
import type { Glyph } from '../glyphs.js';
import { openFile } from '../openFile.js';

/** A file in a conversation: its picture or its kind, its name, its size. */

const ICON: Partial<Record<FileKind, Glyph>> = { image: 'image', video: 'film', audio: 'music', spreadsheet: 'table', code: 'code', webpage: 'globe', app: 'apps', archive: 'zip' };
export const iconFor = (f: { name: string; mediaType: string; kind?: Artifact['kind'] }): Glyph => ICON[fileKind({ kind: f.kind ?? 'file', mediaType: f.mediaType, name: f.name } as Pick<Artifact, 'kind' | 'mediaType' | 'name'>)] ?? 'doc';

export function usePicture(sha256: string | null, mediaType: string): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    setUrl(null);
    if (!sha256 || !mediaType.startsWith('image/')) return undefined;
    let live = true;
    let made: string | null = null;
    void loadAttachmentUrl(sha256, mediaType).then(
      (u) => {
        if (!live) return URL.revokeObjectURL(u);
        made = u;
        setUrl(u);
      },
      () => undefined,
    );
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [sha256, mediaType]);
  return url;
}

export function Tile({ name, note, mediaType, picture, kind, onOpen, onRemove }: { name: string; note: string; mediaType: string; picture?: string | null | undefined; kind?: Artifact['kind']; onOpen?: () => void; onRemove?: () => void }): JSX.Element {
  const inside = (
    <>
      {picture ? (
        <img src={picture} alt="" />
      ) : (
        <span className={p('att-i')}>
          <G i={iconFor({ name, mediaType, ...(kind ? { kind } : {}) })} s={16} />
        </span>
      )}
      <span className={p('two')}>
        <span className={p('clip')} title={name}>
          {name}
        </span>
        <small className={p('muted')}>{note}</small>
      </span>
    </>
  );
  if (onRemove)
    return (
      <span className={p('att rm')} role="group" aria-label={name}>
        {inside}
        <button type="button" className={p('att-x')} aria-label={`Remove ${name}`} onClick={onRemove}>
          <G i="x" s={12} />
        </button>
      </span>
    );
  return (
    <span
      className={p('att')}
      role="button"
      tabIndex={0}
      aria-label={`Open ${name}`}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        onOpen?.();
      }}
    >
      {inside}
    </span>
  );
}

function One({ target, name, kind, among }: { target: ViewerTarget; name: string; kind?: Artifact['kind']; among: readonly ViewerTarget[] }): JSX.Element {
  const picture = usePicture(target.sha256, target.mediaType);
  return <Tile name={name} note={formatBytes(target.bytes)} mediaType={target.mediaType} picture={picture} {...(kind ? { kind } : {})} onOpen={() => openFile(target, { list: among })} />;
}

export function Given({ files }: { files: readonly Attachment[] }): JSX.Element | null {
  if (files.length === 0) return null;
  const all = files.map((a) => ({ sha256: a.sha256, name: a.name, mediaType: a.mediaType, bytes: a.bytes }));
  return (
    <div className={p('atts')}>
      {files.map((a, i) => (
        <One key={a.id} name={a.name} target={all[i]!} among={all} />
      ))}
    </div>
  );
}

export function Made({ files }: { files: readonly Artifact[] }): JSX.Element | null {
  if (files.length === 0) return null;
  const all = files.map(artifactTarget);
  return (
    <div className={p('atts')}>
      {files.map((a, i) => (
        <One key={a.id} name={a.title || a.name} kind={a.kind} target={all[i]!} among={all} />
      ))}
    </div>
  );
}
