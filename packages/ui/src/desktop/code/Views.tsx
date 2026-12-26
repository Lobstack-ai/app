import { lazy, useEffect, useState } from 'react';
import { G, p } from '../p.js';
import { Btn, Nothing } from '../parts.js';
import { useLook } from './look.js';
import { CARE } from './parts.js';
import { formatBytes } from '../../lib/format.js';
import { baseName, type CodeSession, type Doc } from './session.js';

const CodeDiff = lazy(() => import('./Editor.js').then((m) => ({ default: m.CodeDiff })));

/** The file on disk moved on while there is work here. Nothing was written over; the person says which stays. */
export function Stale({ session: s, path, gone, dirty }: { session: CodeSession; path: string; gone: boolean; dirty: boolean }): JSX.Element {
  return (
    <div className="os-stale" role="alert">
      <G d={CARE} s={15} />
      <span className={p('grow')}>
        {gone ? `${baseName(path)} is not on disk any more.` : `${baseName(path)} changed on disk while you were editing it.`} <span className={p('muted')}>{gone ? 'Save it to put it back' : 'Your work is here, and nothing was written over'}</span>
      </span>
      {gone ? null : (
        <Btn kind="ghost sm" onClick={() => void s.take(path)}>
          Use the One on Disk
        </Btn>
      )}
      {gone && !dirty ? (
        <Btn kind="ghost sm" onClick={() => s.close({ kind: 'file', path }, true)}>
          Close
        </Btn>
      ) : null}
      <Btn kind="sm" onClick={() => void s.save(path, true)}>
        {gone ? 'Save It Again' : 'Keep Mine'}
      </Btn>
    </div>
  );
}

export function Diff({ session: s, path, onDiscard }: { session: CodeSession; path: string; onDiscard: () => void }): JSX.Element {
  const look = useLook();
  const [before, setBefore] = useState<string | null | undefined>(undefined);
  const change = s.status?.files.find((f) => f.path === path);
  const gone = change?.unstaged === 'D' || change?.staged === 'D';
  useEffect(() => {
    let live = true;
    void (async () => {
      await s.editor();
      const was = await s.ask('code.before', { path: change?.from ?? path }).catch(() => ({ text: null }));
      if (!gone) await s.load(path).catch((e: unknown) => s.say(e));
      if (live) setBefore(was.text);
    })();
    return () => {
      live = false;
    };
  }, [path, s, s.status?.head, gone]);
  const doc = s.docs.get(path);
  return (
    <div className="os-diff">
      <div className={p('idh')}>
        <b>{path}</b>
        <small className={p('muted')}>{!change ? 'Nothing has changed since the last commit' : gone ? 'Deleted since the last commit' : before === null ? 'New since the last commit' : 'Changes since the last commit'}</small>
        <span className={p('grow')} />
        {change ? (
          <Btn kind="sm subtle" onClick={onDiscard}>
            Undo These Changes
          </Btn>
        ) : null}
        {gone ? null : (
          <Btn kind="sm ghost" onClick={() => void s.openFile(path)}>
            Open the File
          </Btn>
        )}
        <Btn kind="sm ghost" onClick={() => s.close({ kind: 'diff', path })}>
          Close
        </Btn>
      </div>
      {before === undefined || (!gone && !doc) ? (
        <div className="os-monaco" aria-busy="true" />
      ) : doc && !doc.model ? (
        <Nothing i="doc" title="No Changes to Show">
          {baseName(path)} isn’t text that can be compared here
        </Nothing>
      ) : (
        <CodeDiff session={s} look={look} path={path} before={before ?? ''} language={doc?.model?.getLanguageId() ?? 'plaintext'} />
      )}
    </div>
  );
}

/** A file that isn't edited here: a picture is shown, and anything else says why. */
export function CantEdit({ session: s, path, why, size }: { session: CodeSession; path: string; why: Doc['why']; size: number }): JSX.Element {
  const [src, setSrc] = useState<string | null>(null);
  const picture = why === 'binary' && /\.(png|jpe?g|gif|webp|bmp|ico|avif)$/i.test(path);
  useEffect(() => {
    setSrc(null);
    const at = s.root;
    if (!picture || !at) return undefined;
    let live = true;
    void s.actions.transport.request('files.preview', { path: at.root + at.sep + path.split('/').join(at.sep) }).then(
      (r) => {
        if (live && r.kind === 'image') setSrc(`data:${r.mime};base64,${r.base64}`);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [s, path, picture]);
  if (src) return <div className="os-picture">{<img src={src} alt={baseName(path)} />}</div>;
  return (
    <div className={`${p('gt-em')} os-cant`}>
      <G i="doc" s={26} w={1.4} c="var(--t3)" />
      <b>{why === 'big' ? 'Too Big to Edit Here' : why === 'binary' ? 'Not a Text File' : 'Not Safe to Edit Here'}</b>
      <small className={p('muted')}>
        {why === 'big'
          ? `${baseName(path)} is ${formatBytes(size)}. Files up to 4 MB open here`
          : why === 'binary'
            ? `${baseName(path)} is ${formatBytes(size)} of data with no text to show`
            : `${baseName(path)} isn’t written in UTF-8, so saving it from here could lose letters`}
      </small>
    </div>
  );
}
