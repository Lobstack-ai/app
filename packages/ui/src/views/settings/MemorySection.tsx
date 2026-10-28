import { MAX_MEMORY_BUDGET_CHARS, MIN_MEMORY_BUDGET_CHARS } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { MemoryList } from '../MemoryList.js';
import { TastePanel } from '../../components/TastePanel.js';
import { Group, Row, Saved, SectionHead, useSaveOnBlur } from './ui.js';

/*
 * Settings › Memory: your own memory, everything agents remember, your taste,
 * the knowledge every agent reads, and how much of it goes on one turn.
 */

export function MemorySection(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const workspace = state.workspace;
  const knowledge = useSaveOnBlur(workspace?.knowledgeMd ?? '', (next) => actions.updateWorkspace({ knowledgeMd: next }));
  const budget = useSaveOnBlur(String(workspace?.memoryBudgetChars ?? ''), (next) =>
    actions.updateWorkspace({ memoryBudgetChars: Number(next) }),
  );

  return (
    <>
      <SectionHead title="Memory" />
      <MemoryList />

      <Group label="Your taste" note="Noticed from your edits and thumbs. Each agent’s own taste is on its profile.">
        <div className="sx-card__body">
          <TastePanel botId={null} who="your agents" />
        </div>
      </Group>

      <Group label="Shared knowledge">
        <Row
          name="Read by every agent, every turn"
          hint={
            knowledge.state === 'idle' ? (
              'Facts only: what the company does, who the customers are. Markdown.'
            ) : (
              <Saved state={knowledge.state} />
            )
          }
        >
          <textarea
            className="field field--knowledge sx-textarea"
            aria-label="Shared knowledge"
            rows={8}
            spellCheck
            value={knowledge.draft}
            onChange={(e) => knowledge.setDraft(e.target.value)}
            onBlur={knowledge.commit}
          />
        </Row>
        {state.simple ? null : (
          <Row
            name="Memory budget"
            hint={
              budget.state === 'idle' ? (
                'Characters of notes and knowledge per turn; pinned notes always stay'
              ) : (
                <Saved state={budget.state} />
              )
            }
            control={
              <input
                className="field sx-field sx-field--num"
                type="number"
                inputMode="numeric"
                aria-label="Memory budget, in characters"
                min={MIN_MEMORY_BUDGET_CHARS}
                max={MAX_MEMORY_BUDGET_CHARS}
                step={1000}
                value={budget.draft}
                onChange={(e) => budget.setDraft(e.target.value)}
                onBlur={() => {
                  const n = Number(budget.draft);
                  if (!Number.isFinite(n) || n < MIN_MEMORY_BUDGET_CHARS || n > MAX_MEMORY_BUDGET_CHARS) {
                    budget.setDraft(String(workspace?.memoryBudgetChars ?? ''));
                    return;
                  }
                  budget.commit();
                }}
              />
            }
          />
        )}
      </Group>
    </>
  );
}
