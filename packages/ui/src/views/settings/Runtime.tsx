import { RuntimeList } from '../../components/RuntimeList.js';
import { SectionHead } from './ui.js';

/*
 * Settings › Runtime (what was "What agents cost", before that "AI & Usage",
 * and before that "AI Account"): what runs your agents and who bills it, and
 * each runtime's setup. Usage, the plan and bought credit moved to Spend,
 * where the cost already was (views/PlanUsage.tsx). Model routing, web search
 * keys and the price list are in Advanced (app sweep, 2026-12-13).
 */

export function RuntimeSection(): JSX.Element {
  return (
    <>
      <SectionHead title="Runtime" />
      <RuntimeList />
    </>
  );
}
