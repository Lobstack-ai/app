/**
 * Fixture answers for skill history and the replay test (bots that learn,
 * step 3), so the window, its tests and the recorded flows show something
 * real-looking without a daemon.
 */
import { summarize, unifiedDiff, type ReplayCase, type ReplayChange, type ReplayReport, type Skill, type SkillVersion } from '@harness/core';

const HOUR = 3_600_000;

/** A skill's history: the current words, and before them the same minus their last line. */
export function fixtureSkillVersions(skill: Skill, now = Date.now()): SkillVersion[] {
  const current = skill.currentVersion ?? 1;
  const lines = skill.body.split('\n');
  const earlier = lines.slice(0, Math.max(1, lines.length - 1)).join('\n');
  const out: SkillVersion[] = [];
  for (let n = current; n >= 1; n--) {
    out.push({
      id: `skv_${skill.id}_${n}`,
      skillId: skill.id,
      n,
      title: skill.title,
      description: skill.description,
      body: n === current ? skill.body : earlier,
      createdAt: new Date(now - (current - n + 1) * 26 * HOUR).toISOString(),
      createdBy: null,
      source: n === 1 ? 'import' : 'user',
      improvementId: null,
    });
  }
  return out;
}

export function fixtureSkillDiff(skill: Skill, a: number, b: number): string {
  const vs = fixtureSkillVersions(skill);
  const body = (n: number) => vs.find((v) => v.n === n)?.body ?? skill.body;
  return unifiedDiff({ path: `${skill.slug}/SKILL.md`, before: body(a), after: body(b) });
}

export function fixtureReplay(botId: string, change: ReplayChange, now = Date.now()): ReplayReport {
  const signOff = change.kind === 'skill' ? /sign off with "([^"]+)"/i.exec(change.body)?.[1] : undefined;
  const mk = (prompt: string, base: string, verdict: ReplayCase['verdict'], reason: string): ReplayCase => ({
    runId: `run_fx_${prompt.length}`,
    prompt,
    baselineOutput: base,
    candidateOutput: signOff ? `${base}\n\n${signOff}` : `${base}\n\n(Shorter, and in the order asked for.)`,
    checks: signOff ? [{ name: `Includes “${signOff.toLowerCase()}”`, baseline: false, candidate: true }] : [],
    judge: { winner: verdict === 'better' ? 'candidate' : verdict === 'worse' ? 'baseline' : 'tie', reason },
    verdict,
    costUsd: 0.011,
  });
  const cases = [
    mk('Draft the release notes for 0.11.12', '## What changed\n- Agents know what they can do\n- Faster repo cloning', 'better', 'B follows the correction the person gave twice.'),
    mk('Write up last week’s merged PRs for the team', '- #170 Scorecard\n- #176 Capabilities', 'better', 'B is ready to send without changes.'),
    mk('Summarise the hotfix', 'Fixed the updater on Windows.', 'tie', 'Both answer the request equally well.'),
  ];
  return { id: `rpl_fx_${now}`, botId, change, cases, ...summarize(cases), note: null, createdAt: now };
}
