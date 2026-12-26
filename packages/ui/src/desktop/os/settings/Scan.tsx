import { useEffect, useState } from 'react';
import { useActions, useAppState } from '../../../state/app.js';
import { handTo } from '../../ask.js';
import { filesAt, filesChanged } from '../../filesAt.js';
import { G, p } from '../../p.js';
import { Btn, Pick } from '../../parts.js';
import { Seg, useDo } from './rows.js';

/** Put pages on the glass, look at them, and keep them as one file. */
export function Scan({ from, onClose }: { from: { id: string; name: string }; onClose: () => void }): JSX.Element {
  const actions = useActions();
  const run = useDo();
  const agents = useAppState().bots.filter((b) => !b.archived);
  const [pages, setPages] = useState<Array<{ page: string; preview: string }>>([]);
  const [busy, setBusy] = useState(false);
  const [as, setAs] = useState<'pdf' | 'photo'>('pdf');
  const [color, setColor] = useState(true);
  const [folders, setFolders] = useState<ReadonlyArray<readonly [path: string, name: string]>>([]);
  const [folder, setFolder] = useState('');
  const [to, setTo] = useState('');
  useEffect(() => {
    void actions.transport.request('files.places', {}).then(
      ({ places }) => {
        const list = ['documents', 'downloads', 'pictures', 'desktop'].flatMap((id) => places.filter((x) => x.id === id).map((x) => [x.path, x.name] as const));
        setFolders(list);
        setFolder(list[0]?.[0] ?? '');
      },
      () => undefined,
    );
  }, [actions]);
  useEffect(() => {
    const esc = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || document.getElementById('tbmenu')) return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    globalThis.addEventListener('keydown', esc, true);
    return () => globalThis.removeEventListener('keydown', esc, true);
  }, [onClose]);
  const take = async (): Promise<void> => {
    setBusy(true);
    const page = await run('machine.scan', { id: from.id, color });
    setBusy(false);
    if (page) setPages((l) => [...l, page]);
  };
  const save = async (): Promise<void> => {
    setBusy(true);
    const day = new Date().toLocaleDateString(undefined, { month: 'long', day: 'numeric' });
    const got = await run('machine.saveScan', { pages: pages.map((x) => x.page), as, path: folder, name: `Scan ${day}` });
    setBusy(false);
    if (!got) return;
    filesChanged();
    onClose();
    const name = got.path.split(/[\\/]/).pop() ?? 'Your scan';
    if (to) await handTo(actions, to, `I just scanned “${name}”. It is at ${got.path}. Read it and tell me what it is`);
    else actions.store.toast('info', `${name} saved in ${folders.find(([x]) => x === folder)?.[1] ?? 'that folder'}`, { label: 'Show', run: () => filesAt.folder(folder) });
  };
  const who = agents.find((a) => a.id === to);
  return (
    <div id="sc-sheet">
      <div className={p('st-scrim')} onClick={onClose} />
      <div className={p('pr-box')} role="dialog" aria-modal="true" aria-label="Scan a document">
        <div className={p('pr-prev sc')}>
          {pages.length > 0 ? (
            pages.map((x, i) => (
              <figure key={x.page + String(i)}>
                <span className={p('pr-side')} style={{ width: 280, height: 362 }}>
                  <img src={x.preview} alt={`Page ${i + 1}`} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
                </span>
                <figcaption className={p('num')}>{pages.length > 1 ? `${i + 1} of ${pages.length}` : '\u00a0'}</figcaption>
              </figure>
            ))
          ) : (
            <div className={p('sc-e', busy && 'on')}>
              <span />
              {busy ? null : <p className={p('muted')}>Put the page face down on the glass, or in the feeder on top</p>}
            </div>
          )}
        </div>
        <div className={p('pr-opt')}>
          <div className={p('row')}>
            <span className={p('two grow')}>
              <b className={p('wl-st')}>Scan</b>
              <small className={p('muted')}>{from.name}</small>
            </span>
            <Btn kind="ghost icon" aria-label="Close" onClick={onClose}>
              <G i="x" s={16} />
            </Btn>
          </div>
          <div className={p('pr-l')}>
            <div className={p('pr-r')}>
              <span className={p('grow')}>Save as</span>
              <Seg className={p('pr-seg')} label="Save as" value={as} options={[['pdf', 'PDF'], ['photo', 'Photo']]} onPick={setAs} />
            </div>
            <div className={p('pr-r')}>
              <span className={p('grow')}>Color</span>
              <Seg className={p('pr-seg')} label="Color" value={color ? 1 : 0} options={[[1, 'Color'], [0, 'Black and White']]} onPick={(v) => setColor(v === 1)} />
            </div>
            <div className={p('fld')}>
              Folder
              <Pick label="Folder" value={folder} options={folders} onPick={setFolder} />
            </div>
            <div className={p('fld')}>
              Then give it to
              <Pick label="Then give it to" value={to} options={[['', 'Nobody'], ...agents.map((a) => [a.id, a.name] as const)]} onPick={setTo} />
            </div>
            {who ? <small className={p('muted')}>{who.name} gets a message about this scan. It asks you before it opens anything else in the folder</small> : null}
          </div>
          <div className={p('pr-f')}>
            {pages.length > 0 ? (
              <>
                <Btn disabled={busy} onClick={() => void take()}>
                  {busy ? 'Scanning…' : 'Scan Another Page'}
                </Btn>
                <Btn kind="white" disabled={busy || !folder} onClick={() => void save()}>
                  Save
                </Btn>
              </>
            ) : (
              <>
                <span className={p('grow')} />
                <Btn kind="white" disabled={busy} onClick={() => void take()}>
                  {busy ? 'Scanning…' : 'Scan'}
                </Btn>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
