import { useEffect, useState } from 'react';
import { useActions, useAppState } from '../../state/app.js';
import { useCanvas } from '../../lib/canvasState.js';
import { RepoAdd } from '../../components/RepoPanel.js';
import { CodeTab } from '../../components/canvas/CodeTab.js';
import { G, p } from '../p.js';
import { Body, Nothing, Older, Pop, WindowKeys } from '../parts.js';

/** Lobstack Code: your repositories and folders of code, their branches, and what agents changed. */
export function CodeApp({ front }: { front: boolean }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const canvas = useCanvas();
  const [picked, setPicked] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  /* Opened from a conversation: that repository, on that conversation's branch, at that file. */
  const asked = canvas.items.find((i) => i.key === canvas.active && i.kind === 'code');
  useEffect(() => {
    if (asked?.kind !== 'code') return;
    setPicked(asked.repoId);
    setAdding(false);
  }, [asked]);
  useEffect(() => void actions.refreshRepos(), [actions]);

  const repo = state.repos.find((r) => r.id === picked) ?? (adding ? undefined : (state.repos.find((r) => r.state === 'ready') ?? state.repos[0]));
  const open = canvas.items.find((i) => i.kind === 'code' && i.repoId === repo?.id);
  const item = open?.kind === 'code' ? open : repo ? { kind: 'code' as const, key: `code:${repo.id}`, repoId: repo.id, threadId: null, ref: null, reveal: null } : null;
  return (
    <div className={p('wfull lobapp ide vsc')}>
      <div className={p('mh vt')}>
        <WindowKeys />
        <span className={p('grow')} />
        <button
          type="button"
          className={p('vcc')}
          aria-haspopup="menu"
          aria-label="Choose a project"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setMenu({ x: r.left, y: r.bottom + 6 });
          }}
        >
          <G i="folder" s={13} />
          <span>{adding || !repo ? 'Add a Project' : repo.name}</span>
          <G i="chevd2" s={12} />
        </button>
        <span className={p('grow')} />
        <button type="button" className={p('btn ghost sm')} onClick={() => setAdding(true)}>
          <G i="plus" s={14} />
          &nbsp;Add a Project
        </button>
      </div>
      {adding || !item || !repo ? (
        <Body front={front} className="scroll pad20">
          <Older className="os-addrepo">
            <h1>Open a Project</h1>
            <p>A folder on this computer, or a repository from GitHub or anywhere else</p>
            <RepoAdd
              onAdded={(r) => {
                setAdding(false);
                setPicked(r.id);
              }}
            />
          </Older>
        </Body>
      ) : repo.state === 'ready' ? (
        <CodeTab key={repo.id} item={item} ide />
      ) : (
        <Nothing i="code" title={repo.state === 'error' ? 'This Project Can’t Open' : 'Getting It Ready'}>
          {repo.error ?? 'It opens here as soon as it is copied'}
        </Nothing>
      )}
      {menu ? (
        <Pop
          at={menu}
          onClose={() => setMenu(null)}
          rows={[
            ...state.repos.map((r) => ({
              label: r.name,
              on: !adding && r.id === repo?.id,
              note: r.state === 'ready' ? undefined : r.state === 'error' ? 'Can’t open' : 'Getting ready',
              run: () => {
                setAdding(false);
                setPicked(r.id);
              },
            })),
            ...(state.repos.length > 0 ? [null] : []),
            { label: 'Add a Project…', run: () => setAdding(true) },
          ]}
        />
      ) : null}
    </div>
  );
}
