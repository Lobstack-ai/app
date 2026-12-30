/**
 * Astac in Lobstack Code: check, try and test a program, and install it.
 *
 * TRYING IS NOT RUNNING. The language runs the program against a copy of the
 * project's own text files held in memory. What it would pay, send or save is
 * written down and nothing more, so it needs no approval: there is nothing to
 * approve. An installed agent runs for real, and asks as every agent does.
 */

import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { ErrorCodes, ProtocolError, type AstacAgentWords, type AstacChecked, type AstacInstall, type AstacTested, type AstacTried, type Bot, type CodePlace } from '@harness/core';
import { astac } from '@harness/runtime';
import type { ChangesDeps } from './changes.js';
import { filesIn, placeOf, readIn } from './codeService.js';
import { personTimeZone } from './routines.js';
import { SHELF } from './storeAstac.js';

const PROGRAM_MAX = 400_000;
const FILES = 400;
const FILE_MAX = 200_000;
const ALL_MAX = 4_000_000;

function program(text: unknown): string {
  if (typeof text !== 'string' || text.length > PROGRAM_MAX) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'That program is too long.');
  // These two part the pieces of what the language is handed.
  if (/[\u0001\u0002]/.test(text)) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'That file has letters in it a program can’t have.');
  return text;
}
const words = (a: Partial<AstacAgentWords> & { name: string }): AstacAgentWords => ({
  name: a.name, uses: a.uses ?? [], can: a.can ?? [], asksFirst: a.asksFirst ?? [], builds: a.builds ?? [], sites: a.sites ?? [],
  limit: a.limit ?? null, runs: a.runs ?? null, cron: a.cron ?? null, tests: a.tests ?? 0, needs: a.needs ?? [],
});
const checked = (r: astac.Looked): AstacChecked => ({
  ok: r.ok,
  /* A line of something it imports by name isn't a line of the file that is open. */
  problems: (r.problems ?? []).map((p) => (astac.byName(p.file) ? { line: 0, col: 0, end: 0, msg: astac.problemText([{ ...p, help: null }]), help: p.help ?? null } : { line: p.line ?? 0, col: p.col ?? 0, end: p.end ?? 0, msg: p.msg, help: p.help ?? null })),
  agents: (r.agents ?? []).map(words),
});

const PACKAGE = /^[a-z][a-z0-9-]*@\d+\.\d+\.\d+\.astc$/;
type Where = Partial<CodePlace>;

/** The packages in the person's project, where programs import them from: packages/dates@1.1.0.astc. */
export async function projectPackages(deps: ChangesDeps, p: Where): Promise<astac.StateFile[]> {
  if (p.repoId === undefined) return [];
  const at = { ...p, repoId: p.repoId };
  const names = await readdir(join(placeOf(deps, at).root, 'packages')).catch(() => [] as string[]);
  const all = names.filter((n) => PACKAGE.test(n)).sort().slice(0, 50).map(async (n): Promise<astac.StateFile[]> => {
    const f = await readIn(deps, { ...at, path: `packages/${n}` }).catch(() => null);
    return f?.text && f.size <= FILE_MAX && !/[\u0001\u0002]/.test(f.text) ? [[`${astac.PACKAGES}${n}`, f.text]] : [];
  });
  return (await Promise.all(all)).flat();
}
/** What comes with LobstackOS first: under one name and version there is one package. */
const here = async (deps: ChangesDeps, p: Where): Promise<astac.StateFile[]> => [...SHELF, ...(await projectPackages(deps, p))];

export const checkAstac = async (deps: ChangesDeps, p: Where & { text: string }): Promise<AstacChecked> => checked(astac.look('check', program(p.text), { files: await here(deps, p) }));

export async function testAstac(deps: ChangesDeps, p: Where & { text: string }): Promise<AstacTested> {
  const r = astac.look('test', program(p.text), { files: await here(deps, p) });
  return { checked: checked(r), tests: (r.tests ?? []).map((t) => ({ name: t.name, ok: t.ok, problem: typeof t.problem === 'string' ? t.problem : (t.problem?.msg ?? null) })) };
}

/** Its own echo of each question: the card and the receipts say it better. */
const ECHO = /^\s+\? /;

export async function tryAstac(deps: ChangesDeps, p: CodePlace & { text: string; answers: string; give?: Record<string, string>; trace?: boolean }): Promise<AstacTried> {
  const text = program(p.text);
  const answers = String(p.answers ?? '').replace(/[^yn]/g, '').slice(0, 200);
  placeOf(deps, p);
  const files = await here(deps, p);
  let size = 0;
  for (const path of (await filesIn(deps, p)).files) {
    if (files.length >= FILES + SHELF.length || size > ALL_MAX) break;
    const f = await readIn(deps, { ...p, path }).catch(() => null);
    if (!f?.text || f.size > FILE_MAX || /[\u0001\u0002]/.test(f.text)) continue;
    files.push([path, f.text]);
    size += f.size;
  }
  for (const [name, value] of Object.entries(p.give ?? {}).slice(0, 20)) files.push([`give:${name}`, String(value).replace(/[\u0001\u0002]/g, '')]);
  const [day, time] = astac.dayAndTime(new Date(), personTimeZone());
  const r = astac.look(p.trace ? 'debug' : 'run', text, { answers, day, time, files });
  return {
    ...checked(r),
    who: r.who ?? '',
    out: (r.out ?? []).filter((l) => !ECHO.test(l)),
    receipts: r.receipts ?? [],
    ask: r.waiting == null ? null : { question: r.waiting, who: r.asker ?? r.who ?? '', acts: r.acts ?? [], all: r.allActs === true, allows: r.allows ?? [], stops: r.stops ?? null },
    stopped: r.stopped ? { msg: r.stopped.msg, line: r.stopped.line ?? 0 } : null,
    ...(r.trace ? { trace: { ...r.trace, steps: r.trace.steps.map((x) => ({ ...x, out: (r.out ?? []).slice(0, x.out).filter((l) => !ECHO.test(l)).length })) } } : {}),
  };
}

export async function installAstac(p: { text: string; go?: boolean }, by: { look: (text: string) => { agent: AstacAgentWords; more: string[]; fresh: boolean }; card: (text: string) => Promise<string>; install: (text: string, card: string) => Promise<Bot | null> }): Promise<{ install: AstacInstall; bot: Bot | null }> {
  const text = program(p.text);
  const { agent, more, fresh } = by.look(text);
  // The same rules as an agent asking to install one: a name that is taken, an app that isn't connected.
  const card = await by.card(text).catch((err: unknown) => {
    throw new ProtocolError(ErrorCodes.CONFLICT, err instanceof Error ? err.message : String(err));
  });
  return { install: { agent: words(agent), more, fresh }, bot: p.go ? await by.install(text, card) : null };
}
