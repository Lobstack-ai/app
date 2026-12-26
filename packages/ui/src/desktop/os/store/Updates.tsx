import { useState } from 'react';
import type { SkillUpdate } from '@harness/core';
import { useActions, useAppState } from '../../../state/app.js';
import { AppIcon, G, p } from '../../p.js';
import { Btn } from '../../parts.js';

/** Store › Updates: LobstackOS itself, and skills from the library whose words have changed. */
export function Updates({ updates, onDone }: { updates: readonly SkillUpdate[]; onDone: () => Promise<void> }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [busy, setBusy] = useState<string | null>(null);
  const update = async (list: readonly SkillUpdate[]): Promise<void> => {
    for (const u of list) {
      setBusy(u.skillId);
      try {
        await actions.transport.request('skill.updateFromLibrary', { skillId: u.skillId });
      } catch (err) {
        actions.store.toast('warn', err instanceof Error ? err.message : String(err));
      }
    }
    setBusy(null);
    await onDone();
  };
  const plain = updates.filter((u) => !u.changedHere);
  return (
    <>
      <div className={p('st-ph')}>
        <div className={p('h1')}>Updates</div>
        <p className={p('muted')}>{updates.length === 0 ? 'Your skills are up to date' : 'Nothing changes until you say so. The words a skill had stay in its versions'}</p>
        {plain.length > 1 ? (
          <Btn kind="white" disabled={busy !== null} onClick={() => void update(plain)}>
            Update All {plain.length}
          </Btn>
        ) : null}
      </div>
      {updates.map((u) => (
        <div key={u.skillId} className={p('st-box st-up')}>
          <span className={p('st-tile')} style={{ width: 44, height: 44, borderRadius: 11, background: '#2B3040' }} aria-hidden="true">
            <G i="book" s={22} />
          </span>
          <div className={p('grow')}>
            <b>{u.title}</b>
            <p className={p('muted')} style={{ margin: '2px 0 8px' }}>
              {u.added === 0 && u.removed === 0 ? 'A new name or description' : `${u.added === 1 ? '1 new line' : `${u.added} new lines`}, ${u.removed} taken out`}
            </p>
            <small className={p('muted')}>{u.changedHere ? 'You or an agent changed this one. Updating replaces those words' : 'Same skill, better words'}</small>
          </div>
          <div className={p('st-upb')}>
            <Btn kind="ghost" onClick={() => actions.store.setAppsPage({ kind: 'skill', skillId: u.skillId })}>
              Look
            </Btn>
            <Btn kind="white" disabled={busy !== null} onClick={() => void update([u])}>
              {busy === u.skillId ? 'Updating' : 'Update'}
            </Btn>
          </div>
        </div>
      ))}
      <div className={p('st-box st-up')}>
        <AppIcon src="/desktop/lobstack.webp" size={44} radius={12} />
        <div className={p('grow')}>
          <b>LobstackOS{/^\d/.test(state.daemonVersion ?? '') ? ` ${state.daemonVersion}` : ''}</b>
          <p className={p('muted')} style={{ margin: '2px 0 0' }}>
            New versions bring new skills and apps with them
          </p>
        </div>
        <div className={p('st-upb')}>
          <Btn onClick={() => actions.store.openSettings('about')}>Check</Btn>
        </div>
      </div>
    </>
  );
}
