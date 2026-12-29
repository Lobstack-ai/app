import { useActions } from '../../../state/app.js';
import { goApp } from '../../goApp.js';
import { charmFile } from '../../custom/cursors.js';
import { levelOf, QUESTS, useShelf, type Quest, type QuestPlace } from '../../custom/shelf.js';
import { G, p } from '../../p.js';
import { Btn } from '../../parts.js';
import { cursorPrefs } from '../../prefs.js';
import type { Page } from './listings.js';

/** Your shelf: nine things, each earned by doing something real here (custom/shelf.ts). */

export function useQuestGo(go: (page: Page, sub?: string) => void): (to: QuestPlace) => void {
  const actions = useActions();
  return (to) => {
    if (to === 'schedule') return actions.setView({ kind: 'routines' });
    if (to === 'team') return actions.setView({ kind: 'new_channel' });
    if (to === 'code') return goApp('code');
    if (to === 'local') return go('models', 'On This Computer');
    go(to);
  };
}

/** The nine in a row, with the next one to go for. On the Store's first page. */
export function ShelfStrip({ onOpen, onGo }: { onOpen: () => void; onGo: (to: QuestPlace) => void }): JSX.Element {
  const earned = useShelf();
  const next = QUESTS.find((q) => !earned.includes(q.id));
  const level = levelOf(earned.length);
  return (
    <div className="os-strip">
      <button type="button" className="os-strip-l" onClick={onOpen} aria-label={`Your shelf. ${earned.length} of ${QUESTS.length}`}>
        <span className={p('two')}>
          <b>{level.name}</b>
          <small className={p('muted num')}>
            {earned.length} of {QUESTS.length} on your shelf
          </small>
        </span>
        <span className="os-strip-r">
          {QUESTS.map((q) => (
            <img key={q.id} src={charmFile(q.id)} alt="" title={q.name} data-on={earned.includes(q.id) || undefined} draggable={false} />
          ))}
        </span>
      </button>
      {next ? (
        <span className="os-strip-n">
          <span className={p('two')}>
            <span>{next.task}</span>
            <small className={p('muted')}>For the {next.name}</small>
          </span>
          <Btn onClick={() => onGo(next.go[1])}>{next.go[0]}</Btn>
        </span>
      ) : null}
    </div>
  );
}

function QuestCard({ q, on, onGo }: { q: Quest; on: boolean; onGo: (to: QuestPlace) => void }): JSX.Element {
  const actions = useActions();
  const { shape } = cursorPrefs.use();
  return (
    <div className="os-quest" data-on={on || undefined}>
      <span className="os-quest-p">
        <img src={charmFile(q.id)} alt="" draggable={false} />
      </span>
      <b>{q.task}</b>
      <small className={p('muted')}>{q.why}</small>
      <span className={p('row g8')}>
        <small className={`${p('grow clip')} os-quest-n`}>
          {on ? <G i="check" s={13} /> : null}
          {q.name}
        </small>
        {!on ? (
          <Btn kind="sm" onClick={() => onGo(q.go[1])}>
            {q.go[0]}
          </Btn>
        ) : shape === q.id ? (
          <small className={p('muted')}>Agents carry it</small>
        ) : (
          <Btn
            kind="sm subtle"
            onClick={() => {
              cursorPrefs.set({ shape: q.id });
              actions.store.toast('info', `Your agents carry the ${q.name} as their cursor`);
            }}
          >
            Give It to Agents
          </Btn>
        )}
      </span>
    </div>
  );
}

export function YourShelf({ onGo }: { onGo: (to: QuestPlace) => void }): JSX.Element {
  const earned = useShelf();
  const level = levelOf(earned.length);
  return (
    <>
      <div className="os-banner os-banner-s" style={{ backgroundImage: 'url("/store/shelf.webp")' }}>
        <div>
          <small>{level.name}</small>
          <div className={p('st-hero-h')}>
            {earned.length} of {QUESTS.length} on your shelf
          </div>
          <p>{level.next ? `${level.left} more and you’re ${/^[AEIOU]/.test(level.next) ? 'an' : 'a'} ${level.next}` : 'Every one. The shelf is full'}</p>
          <span className="os-level" role="progressbar" aria-valuemin={0} aria-valuemax={QUESTS.length} aria-valuenow={earned.length} aria-label="Your shelf">
            {QUESTS.map((q, i) => (
              <i key={q.id} data-on={i < earned.length || undefined} />
            ))}
          </span>
        </div>
      </div>
      <div className="os-quests">
        {QUESTS.map((q) => (
          <QuestCard key={q.id} q={q} on={earned.includes(q.id)} onGo={onGo} />
        ))}
      </div>
      <small className={p('muted wn-n')}>Counted on this computer, and sent nowhere. Nothing here is for approving, spending or coming back every day, and nothing you earn changes what an agent may do</small>
    </>
  );
}
