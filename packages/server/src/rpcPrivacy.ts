/** The Privacy Report, the Store's ratings, and updates to skills from the library. */
import {
  diffLines,
  ErrorCodes,
  parseSkillFile,
  ProtocolError,
  splitLines,
  starterSkill,
  type MethodName,
  type MethodParams,
  type MethodResults,
  type Skill,
  type SkillUpdate,
} from '@harness/core';
import { astac } from '@harness/runtime';
import { searchBazaar } from './payments/discover.js';
import { privacyReport } from './privacy.js';
import type { RpcDeps } from './rpc.js';
import { updateSkill } from './skillService.js';
import { installerFor } from './astacTools.js';
import { installAstac } from './codeAstac.js';
import { filled, PremiumRefused, putBooks } from './storeAstac.js';
import { RatingRefused, type StoreRatings } from './storeRatings.js';

type Handler<M extends MethodName> = (params: MethodParams[M], deps: RpcDeps) => Promise<MethodResults[M]>;
type Methods = 'privacy.report' | 'privacy.set' | 'store.ratings' | 'store.myRating' | 'store.rate' | 'store.services' | 'store.astac' | 'astac.check' | 'skill.updates' | 'skill.updateFromLibrary';

function owner(deps: RpcDeps, message: string): void {
  if (deps.caller !== undefined && deps.caller.kind !== 'owner') throw new ProtocolError(ErrorCodes.FORBIDDEN, message);
}

async function report(deps: RpcDeps): Promise<MethodResults['privacy.report']> {
  const names = new Map((await deps.runtime.models().catch(() => [])).map((m) => [m.id, m.name]));
  const apps = deps.store.connectors.list();
  const plain = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '');
  return privacyReport(deps.store, {
    modelsStayHere: deps.privacy?.modelsStayHere ?? false,
    modelsAreHere: deps.runtime.engine === 'local',
    modelName: (id) => names.get(id) ?? (id || 'A model'),
    appName: (server) => apps.find((c) => plain(c.label) === plain(server) || plain(c.kind) === plain(server))?.label ?? server,
  });
}

async function inWords<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (err) {
    if (err instanceof RatingRefused || err instanceof PremiumRefused) throw new ProtocolError(ErrorCodes.CONFLICT, err.message);
    throw err;
  }
}
function ratings(deps: RpcDeps): StoreRatings {
  owner(deps, 'Ratings go out under the login of the person who owns this computer.');
  if (!deps.storeRatings) throw new ProtocolError(ErrorCodes.CONFLICT, 'Ratings aren’t available here.');
  return deps.storeRatings;
}

/** The library's words for an installed skill, when they are not the ones it has. Null when it is up to date or did not come from the library. */
export function libraryUpdate(deps: Pick<RpcDeps, 'store'>, skill: Skill): { words: ReturnType<typeof parseSkillFile>; update: SkillUpdate } | null {
  if (skill.source !== 'starter') return null;
  const starter = starterSkill(skill.slug);
  if (!starter) return null;
  const words = parseSkillFile(starter.file, starter.slug);
  if (words.title === skill.title && words.description === skill.description && words.body === skill.body) return null;
  const versions = deps.store.skills.versions(skill.id);
  /* The person went back to older words, or wrote their own: theirs, so it is said before it is replaced. */
  const changedHere = versions.some((v) => v.source !== 'import');
  const lines = diffLines(splitLines(skill.body), splitLines(words.body));
  return {
    words,
    update: { skillId: skill.id, slug: skill.slug, title: skill.title, changedHere, added: lines.filter((l) => l.op === '+').length, removed: lines.filter((l) => l.op === '-').length },
  };
}

export const reportHandlers: { [M in Methods]: Handler<M> } = {
  'privacy.report': (_p, deps) => {
    owner(deps, 'Only the person who owns this computer can see its Privacy Report.');
    return report(deps);
  },
  'privacy.set': (p, deps) => {
    owner(deps, 'Only the person who owns this computer can change this.');
    if (!deps.privacy) throw new ProtocolError(ErrorCodes.CONFLICT, 'This can’t be changed here.');
    deps.privacy.modelsStayHere = p.modelsStayHere === true;
    return report(deps);
  },
  'astac.check': async (p) => {
    const program = String(p.program);
    if (program.length > 200_000) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'That program is too long to check here.');
    const r = astac.install({ source: program, files: [], by: 'You', why: '', day: new Date().toISOString().slice(0, 10) });
    return r.ok ? { ok: true, problem: null, can: r.agent.can, asks: r.agent.asksFirst } : { ok: false, problem: astac.problemText(r.problems.slice(0, 1)), can: [], asks: [] };
  },
  'store.services': async (p, deps) => {
    owner(deps, 'Only the person who owns this computer can look for things to pay for.');
    try {
      const found = await searchBazaar(String(p.query ?? '').trim() || 'data', { limit: 40 });
      return {
        services: found.map((f) => {
          const usd = f.prices.map((x) => Number.parseFloat(x)).filter((n) => Number.isFinite(n) && n > 0);
          return { url: f.url, host: new URL(f.url).hostname, description: f.description, prices: f.prices, usd: usd.length > 0 ? Math.min(...usd) : null, payable: f.monad };
        }),
      };
    } catch (err) {
      throw new ProtocolError(ErrorCodes.CONFLICT, `The list of services can’t be read right now: ${err instanceof Error ? err.message : String(err)}`);
    }
  },
  'store.astac': (p, deps) =>
    inWords(
      (async () => {
        owner(deps, 'Only the person who owns this computer can add packages.');
        if (!deps.premium) throw new PremiumRefused('Premium packages aren’t available here.');
        const got = await deps.premium.get(String(p.id));
        const none = { install: null, bot: null, library: null };
        if (got.locked) return { locked: got.locked, says: got.says, ...none };
        const text = filled(got.pack, p.settings);
        /* Parts to copy from, with no agent in it: it goes in a project, and runs nowhere by itself. */
        if (!/^agent\s+[A-Z]/m.test(text)) return { locked: null, says: null, ...none, library: { file: `${String(p.id)}.astc`, text } };
        const dir = deps.orchestrator.astacPrograms();
        const done = await installAstac({ text, ...(p.go === true ? { go: true } : {}) }, installerFor({ store: deps.store, bus: deps.bus, dir, connectors: deps.connectors }));
        if (p.go === true) putBooks(astac.filesDir(dir, done.install.agent.name), got.pack.files);
        return { locked: null, says: null, library: null, ...done };
      })(),
    ),
  'store.ratings': async (_p, deps) => {
    const t = await deps.storeRatings?.totals();
    return { on: t?.on ?? false, ratings: t?.ratings ?? {} };
  },
  'store.myRating': async (p, deps) => ({ stars: await inWords(ratings(deps).read(p.listing)) }),
  'store.rate': async (p, deps) => {
    if (p.stars !== null && (!Number.isInteger(p.stars) || p.stars < 1 || p.stars > 5)) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'A rating is 1 to 5 stars.');
    return { stars: await inWords(ratings(deps).rate(p.listing, p.stars)) };
  },
  'skill.updates': async (_p, deps) => ({ updates: deps.store.skills.list().flatMap((s) => libraryUpdate(deps, s)?.update ?? []) }),
  'skill.updateFromLibrary': async (p, deps) => {
    const skill = deps.store.skills.require(p.skillId);
    const found = libraryUpdate(deps, skill);
    if (!found) return { skill };
    const { title, description, body, version } = found.words;
    return { skill: updateSkill(deps, skill.id, { title, description, body, version }, { source: 'import', createdBy: null }) };
  },
};
