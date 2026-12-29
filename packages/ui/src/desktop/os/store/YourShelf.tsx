import { useActions } from '../../../state/app.js';
import { goApp } from '../../goApp.js';
import { badgeFile, levelOf, QUESTS, useShelf, type Quest, type QuestPlace } from '../../custom/shelf.js';
import { G, p } from '../../p.js';
import { Btn } from '../../parts.js';
import type { Page } from './listings.js';
import { Head } from './parts.js';

/** Your shelf: nine badges, each earned by doing something real here (custom/shelf.ts). */

export function useQuestGo(go: (page: Page, sub?: string) => void): (to: QuestPlace) => void {
  const actions = useActions();
  return (to) => {
    if (to === 'schedule') return actions.setView({ kind: 'routines' });
    if (to === 'team') return actions.setView({ kind: 'new_channel' });
    if (to === 'code') return goApp('code');
    if (to === 'local') return go('models', 'On This Computer');
    if (to === 'astac') return go('lob', 'Astac');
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
            <img key={q.id} src={badgeFile(q.id)} alt="" title={q.name} data-on={earned.includes(q.id) || undefined} draggable={false} />
          ))}
        </span>
      </button>
      {next ? (
        <span className="os-strip-n">
          <span className={p('two')}>
            <span>{next.task}</span>
            <small className={p('muted')}>Earns {next.name}</small>
          </span>
          <Btn onClick={() => onGo(next.go[1])}>{next.go[0]}</Btn>
        </span>
      ) : null}
    </div>
  );
}

function QuestCard({ q, on, onGo }: { q: Quest; on: boolean; onGo: (to: QuestPlace) => void }): JSX.Element {
  return (
    <div className="os-quest" data-on={on || undefined}>
      <img src={badgeFile(q.id)} alt="" draggable={false} />
      <span className={p('two grow')}>
        <b>{q.task}</b>
        <small className={p('muted')}>{q.why}</small>
      </span>
      {on ? (
        <span className="os-quest-n">
          <G i="check" s={14} />
          {q.name}
        </span>
      ) : (
        <Btn onClick={() => onGo(q.go[1])}>{q.go[0]}</Btn>
      )}
    </div>
  );
}

export function YourShelf({ onGo }: { onGo: (to: QuestPlace) => void }): JSX.Element {
  const earned = useShelf();
  const level = levelOf(earned.length);
  return (
    <>
      <Head title={level.name}>{level.next ? `${earned.length} of ${QUESTS.length} badges. ${level.left} more and you’re ${/^[AEIOU]/.test(level.next) ? 'an' : 'a'} ${level.next}` : 'Every badge. Your shelf is full'}</Head>
      <span className="os-level" role="progressbar" aria-valuemin={0} aria-valuemax={QUESTS.length} aria-valuenow={earned.length} aria-label="Your shelf">
        {QUESTS.map((q, i) => (
          <i key={q.id} data-on={i < earned.length || undefined} />
        ))}
      </span>
      <div className="os-quests">
        {QUESTS.map((q) => (
          <QuestCard key={q.id} q={q} on={earned.includes(q.id)} onGo={onGo} />
        ))}
      </div>
      <small className={p('muted wn-n')}>Counted on this computer, and sent nowhere. Nothing here is for approving, spending or coming back every day, and nothing you earn changes what an agent may do</small>
    </>
  );
}
