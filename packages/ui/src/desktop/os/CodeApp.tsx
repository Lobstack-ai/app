import { useAsked } from '../windowAsk.js';
import { useEffect, useMemo, useState } from 'react';
import type { CodePlace } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { useCanvas } from '../../lib/canvasState.js';
import { RepoAdd } from '../../components/RepoPanel.js';
import { CodeIde } from '../code/CodeIde.js';
import { p } from '../p.js';
import { Body, Btn, Nothing, Older, WindowKeys, type MenuRow } from '../parts.js';

/** Lobstack Code: your projects, edited where they are, with an agent beside you. */
export function CodeApp({ front }: { front: boolean }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const canvas = useCanvas();
  const [picked, setPicked] = useState<CodePlace | null>(null);
  const [adding, setAdding] = useState(false);
  /* Opened from a conversation: that project, in that agent's copy when it has one, at that file. */
  const asked = canvas.items.find((i) => i.key === canvas.active && i.kind === 'code');
  useEffect(() => {
    if (asked?.kind !== 'code') return undefined;
    setAdding(false);
    const { repoId, threadId, ref } = asked;
    if (!threadId || ref) return setPicked({ repoId });
    let live = true;
    // A conversation that never worked in this project has no copy of it.
    void actions.transport.request('code.open', { repoId, threadId }).then(
      () => live && setPicked({ repoId, threadId }),
      () => live && setPicked({ repoId }),
    );
    return () => {
      live = false;
    };
  }, [asked, actions]);
  useEffect(() => void actions.refreshRepos(), [actions]);

  const repo = state.repos.find((r) => r.id === picked?.repoId) ?? (adding ? undefined : (state.repos.find((r) => r.state === 'ready') ?? state.repos[0]));
  const place = useMemo((): CodePlace | null => (repo ? { repoId: repo.id, ...(picked?.repoId === repo.id && picked.threadId ? { threadId: picked.threadId } : {}) } : null), [repo?.id, picked]);
  const reveal = asked?.kind === 'code' && asked.repoId === repo?.id ? asked.reveal : null;

  useAsked('code', { open: () => setAdding(true) });
  const projects: MenuRow[] = [
    ...state.repos.map((r) => ({
      label: r.name,
      on: !adding && r.id === repo?.id && !place?.threadId,
      note: r.state === 'ready' ? undefined : r.state === 'error' ? 'Can’t open' : 'Getting ready',
      run: () => {
        setAdding(false);
        setPicked({ repoId: r.id });
      },
    })),
    ...(state.repos.length ? [null] : []),
    { label: 'Add a Project…', run: () => setAdding(true) },
  ];

  if (place && repo?.state === 'ready' && !adding) {
    return <CodeIde key={`${place.repoId}~${place.threadId ?? ''}`} place={place} front={front} projects={projects} onAdd={() => setAdding(true)} onPlace={setPicked} reveal={reveal} />;
  }
  return (
    <div className={p('wfull lobapp ide vsc')}>
      <div className={p('vt')}>
        <div className={p('wcrow')}>
          <WindowKeys />
        </div>
        <span className={p('grow')} />
        {adding && state.repos.length ? (
          <Btn kind="ghost sm" onClick={() => setAdding(false)}>
            Cancel
          </Btn>
        ) : null}
      </div>
      {adding || !repo ? (
        <Body front={front} className="scroll pad20">
          <Older className="os-addrepo">
            <h1>Open a Project</h1>
            <p>A folder on this computer, or a repository from GitHub or anywhere else</p>
            <RepoAdd
              onAdded={(r) => {
                setAdding(false);
                setPicked({ repoId: r.id });
              }}
            />
          </Older>
        </Body>
      ) : (
        <Nothing
          i="code"
          title={repo.state === 'error' ? 'This Project Can’t Open' : 'Getting It Ready'}
          action={
            <Btn kind="ghost" onClick={() => setAdding(true)}>
              Open Another Project…
            </Btn>
          }
        >
          {repo.error ?? 'It opens here as soon as it is copied'}
        </Nothing>
      )}
    </div>
  );
}
