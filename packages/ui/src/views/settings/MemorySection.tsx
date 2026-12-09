import { estimateTokens, MAX_MEMORY_BUDGET_CHARS, MIN_MEMORY_BUDGET_CHARS } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { MemoryList } from '../MemoryList.js';
import { TastePanel } from '../../components/TastePanel.js';
import { Group, Row, Saved, SectionHead, useSaveOnBlur } from './ui.js';

/*
 * Settings › Memory, in the order a beginner needs it
 * (docs/design/memory-for-everyone.md): what is known about you, what every
 * agent knows about your business, then what each agent knows and has done.
 * Your taste and the memory budget come last; the budget is advanced.
 */

/** A real placeholder: shown in the empty box, never saved, never sent, never exported. */
export const KNOWLEDGE_PLACEHOLDER = [
  'For example:',
  '- We are a six-person design studio in Lisbon.',
  '- Our clients are small architecture firms.',
  '- Quotes are in euros, with VAT shown separately.',
  '- Reports start with a two-line summary, details after.',
].join('\n');

function words(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

/**
 * What the knowledge costs, in plain words. "About" because tokens are
 * counted at four characters each here, the same rough count the router uses.
 */
export function knowledgeCostHint(text: string): string {
  const t = text.trim();
  if (!t) return 'Every agent reads this before every request. Write the facts you would otherwise repeat in each conversation.';
  const w = words(t);
  return `Added to every request every agent makes, so it adds to the cost of each one: ${w} ${w === 1 ? 'word' : 'words'}, about ${estimateTokens(t)} tokens each time. Keep it to what matters.`;
}

export function KnowledgeEditor(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const knowledge = useSaveOnBlur(state.workspace?.knowledgeMd ?? '', (next) => actions.updateWorkspace({ knowledgeMd: next }));
  return (
    <Group label="About your business">
      <Row
        name="What every agent should know"
        hint={knowledge.state === 'idle' ? knowledgeCostHint(knowledge.draft) : <Saved state={knowledge.state} />}
      >
        <textarea
          className="field field--knowledge sx-textarea"
          aria-label="About your business: what every agent should know"
          aria-describedby="mem-knowledge-hint"
          rows={6}
          spellCheck
          placeholder={KNOWLEDGE_PLACEHOLDER}
          value={knowledge.draft}
          onChange={(e) => knowledge.setDraft(e.target.value)}
          onBlur={knowledge.commit}
        />
        <p className="sr-only" id="mem-knowledge-hint">
          {knowledgeCostHint(knowledge.draft)}
        </p>
      </Row>
    </Group>
  );
}

export function MemorySection(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const workspace = state.workspace;
  const budget = useSaveOnBlur(String(workspace?.memoryBudgetChars ?? ''), (next) =>
    actions.updateWorkspace({ memoryBudgetChars: Number(next) }),
  );

  return (
    <>
      <SectionHead title="Memory" />
      <MemoryList knowledge={<KnowledgeEditor />} />

      <Group label="Your taste" note="Noticed from your edits and thumbs. Each agent’s own taste is on its profile.">
        <div className="sx-card__body">
          <TastePanel botId={null} who="your agents" />
        </div>
      </Group>

      {state.simple ? null : (
        <Group label="Advanced">
          <Row
            name="Memory budget"
            hint={
              budget.state === 'idle' ? (
                'Characters of notes and knowledge per request; pinned lines always stay'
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
        </Group>
      )}
    </>
  );
}
