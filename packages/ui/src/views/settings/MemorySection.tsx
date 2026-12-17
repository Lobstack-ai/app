import { useActions, useAppState } from '../../state/app.js';
import { MemoryList } from '../MemoryList.js';
import { TastePanel } from '../../components/TastePanel.js';
import { MemoryShareGroup } from './MemoryShare.js';
import { Group, Row, Saved, SectionHead, useSaveOnBlur } from './ui.js';

/*
 * Settings › Memory (briefly "What agents know"), in the order a beginner needs
 * it (docs/design/memory-for-everyone.md): what is known about you, what
 * every agent knows about your business, then what each agent knows and has
 * done, then the preferences noticed from your edits (what was "Your taste").
 *
 * The memory budget field is gone (app sweep, 2026-12-13): nobody could
 * reason about a number of characters. The stored value, or the default,
 * still decides how much is sent; nothing about it changed.
 *
 * Last, what Lobstack may learn from: "Help make Lobstack cheaper"
 * (MemoryShare.tsx), off unless the person turns it on.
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

/** What the knowledge costs, in plain words: how long it is, and that every request carries it. */
export function knowledgeCostHint(text: string): string {
  const t = text.trim();
  if (!t) return 'Every agent reads this before every request. Write the facts you would otherwise repeat in each conversation.';
  const w = words(t);
  return `Every agent reads these ${w} ${w === 1 ? 'word' : 'words'} before every request, so each one costs a little more. Keep it to what matters.`;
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
  return (
    <>
      <SectionHead title="Memory" />
      <MemoryList knowledge={<KnowledgeEditor />} />

      <Group
        id="preferences"
        label="Preferences"
        note="Noticed from your edits and corrections, for every agent. Nothing is kept until you keep it. Each agent’s own are under What it knows."
      >
        <div className="sx-card__body">
          <TastePanel botId={null} who="your agents" />
        </div>
      </Group>

      <MemoryShareGroup />
    </>
  );
}
