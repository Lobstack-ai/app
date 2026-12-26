import { useEffect, useState } from 'react';
import { useActions, useAppState } from '../../state/app.js';
import { useCanvas } from '../../lib/canvasState.js';
import { Branch, Plus } from '../../components/Icon.js';
import { RepoAdd } from '../../components/RepoPanel.js';
import { CodeTab } from '../../components/canvas/CodeTab.js';
import { Nothing, Pane, Side, SideGroup, SideRow } from '../frame.js';

/** Lobstack Code: your repositories and folders of code, their branches, and what agents changed. */
export function CodeApp({ front }: { front: boolean }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const canvas = useCanvas();
  const [picked, setPicked] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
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
    <>
      <Side label="Lobstack Code">
        <SideGroup title="Projects">
          {state.repos.map((r) => (
            <SideRow
              key={r.id}
              icon={<Branch size={15} />}
              label={r.name}
              {...(r.state === 'ready' ? {} : { note: r.state === 'error' ? 'Can’t open' : 'Getting ready' })}
              on={!adding && repo?.id === r.id}
              onClick={() => {
                setAdding(false);
                setPicked(r.id);
              }}
            />
          ))}
          <SideRow icon={<Plus size={14} />} label="Add a Project" on={adding} onClick={() => setAdding(true)} />
        </SideGroup>
      </Side>
      <Pane front={front} fill={!adding && repo?.state === 'ready'} title={adding || !repo ? 'Add a Project' : repo.name} sub={adding || !repo ? undefined : (repo.remoteUrl ?? undefined)}>
        {adding || !item || !repo ? (
          <div className="os-addrepo">
            <p>A folder on this computer, or a repository from GitHub or anywhere else.</p>
            <RepoAdd
              onAdded={(r) => {
                setAdding(false);
                setPicked(r.id);
              }}
            />
          </div>
        ) : repo.state === 'ready' ? (
          <CodeTab key={repo.id} item={item} />
        ) : (
          <Nothing title={repo.state === 'error' ? 'This Project Can’t Open' : 'Getting It Ready'}>{repo.error ?? 'It opens here as soon as it is copied.'}</Nothing>
        )}
      </Pane>
    </>
  );
}
