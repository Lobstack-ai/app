import { useState } from 'react';
import type { TrashItem } from '@harness/core';
import { useActions } from '../../state/app.js';
import { formatBytes } from '../../lib/format.js';
import { deleteForGood, putBack } from '../trash.js';
import { G, p } from '../p.js';
import { Body, Btn, Head, Nothing } from '../parts.js';
import { Sheet } from '../sheet.js';
import { whenChanged } from './FilesApp.js';

/** The Trash, in Files. LobstackOS's own: things deleted in other programs are in the computer's. */
export function TrashView({ front, items }: { front: boolean; items: TrashItem[] | null }): JSX.Element {
  const actions = useActions();
  const [picked, setPicked] = useState<string | null>(null);
  const [asking, setAsking] = useState<'one' | 'all' | null>(null);
  const [busy, setBusy] = useState(false);
  const one = items?.find((i) => i.id === picked);
  const cols = { gridTemplateColumns: 'minmax(0,1.4fr) minmax(0,1.4fr) 110px 90px' };
  const count = items?.length ?? 0;
  const total = (items ?? []).reduce((n, i) => n + (i.size ?? 0), 0);
  const gone = async (): Promise<void> => {
    setBusy(true);
    await deleteForGood(actions, asking === 'one' && one ? [one.id] : null);
    setBusy(false);
    setAsking(null);
    setPicked(null);
  };
  return (
    <div className={p('fmain')}>
      <Head title="Trash" sub="Things you move here stay until you empty it">
        <span className={p('grow')} />
        {one ? (
          <>
            <Btn kind="white" onClick={() => void putBack(actions, [one.id]).then(() => setPicked(null))}>
              Put Back
            </Btn>
            <Btn kind="ghost" onClick={() => setAsking('one')}>
              Delete
            </Btn>
          </>
        ) : null}
        {count > 0 ? <Btn onClick={() => setAsking('all')}>Empty Trash</Btn> : null}
      </Head>
      <Body front={front} className="scroll fpad" role="grid" aria-label="Trash">
        {items === null ? <p className={p('muted')}>Reading the Trash…</p> : null}
        {items && count === 0 ? (
          <Nothing i="trash" title="Trash Is Empty">
            What you delete in LobstackOS comes here first. Other programs use this computer’s own bin
          </Nothing>
        ) : null}
        {count > 0 ? (
          <div className={p('fhead')} style={cols} role="row">
            <span role="columnheader">Name</span>
            <span role="columnheader">Was in</span>
            <span role="columnheader">Deleted</span>
            <span role="columnheader" className={p('r')}>
              Size
            </span>
          </div>
        ) : null}
        {(items ?? []).map((i, n) => (
          <div
            key={i.id}
            role="row"
            tabIndex={picked === i.id || (picked === null && n === 0) ? 0 : -1}
            aria-selected={picked === i.id}
            className={p('frow2', picked === i.id && 'on')}
            style={cols}
            onClick={() => setPicked(i.id)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setPicked(i.id);
              } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                (e.key === 'ArrowDown' ? e.currentTarget.nextElementSibling : e.currentTarget.previousElementSibling as HTMLElement | null)?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
              }
            }}
          >
            <span className={p('row g8 clip')} role="gridcell">
              <G i={i.kind === 'folder' ? 'folder' : 'doc'} s={18} />
              <span className={p('clip')}>{i.name}</span>
            </span>
            <span className={p('muted clip')} role="gridcell" title={i.from}>
              {i.from.slice(0, Math.max(1, i.from.length - i.name.length - 1))}
            </span>
            <span className={p('muted num')} role="gridcell">
              {whenChanged(i.at)}
            </span>
            <span className={p('muted num r')} role="gridcell">
              {i.size === null ? '' : formatBytes(i.size)}
            </span>
          </div>
        ))}
      </Body>
      <div className={p('fstatus')}>
        <span>{count === 0 ? '' : `${count} ${count === 1 ? 'thing' : 'things'}${total > 0 ? ` · ${formatBytes(total)}` : ''}`}</span>
      </div>
      {asking && (asking === 'all' || one) ? (
        <Sheet
          title={asking === 'one' ? `Delete ${one!.name}?` : 'Empty the Trash?'}
          onClose={() => setAsking(null)}
          foot={
            <>
              <span className={p('grow')} />
              <Btn kind="ghost" autoFocus onClick={() => setAsking(null)}>
                Keep
              </Btn>
              <Btn disabled={busy} onClick={() => void gone()}>
                {busy ? 'Deleting' : asking === 'one' ? 'Delete' : 'Empty Trash'}
              </Btn>
            </>
          }
        >
          <p className={p('muted')}>{asking === 'one' ? '' : count === 1 ? `${items![0]!.name} is deleted for good. ` : `All ${count} things in it are deleted for good. `}This can’t be undone</p>
        </Sheet>
      ) : null}
    </div>
  );
}
