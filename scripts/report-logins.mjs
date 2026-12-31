#!/usr/bin/env node
/**
 * What the nightly log-in checks found, as one issue: opened when something
 * breaks, kept up to date while it is, and closed when everything works.
 *
 *   node scripts/report-logins.mjs logins.json plans.json           # says what it would do
 *   node scripts/report-logins.mjs logins.json plans.json --do-it   # does it, with `gh`
 *
 * A red run in the Actions tab is seen by nobody. An issue that belongs to
 * somebody is in their mail the same morning, and one issue is enough: a
 * company that stays broken for a week is told about once.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const TITLE = 'Log-ins that stopped working';
const KEY = /<!-- broken: (.*?) -->/;

/** `open`: the issue that is open now, or null. `files`: what each check wrote; null for one that never finished. */
export function decide(files, open) {
  const lost = files.filter((f) => f === null).length;
  const got = files.filter(Boolean);
  const broken = got.flatMap((f) => f.broken).sort((a, b) => a.name.localeCompare(b.name));
  const mended = got.flatMap((f) => f.mended);
  const total = got.flatMap((f) => f.results).filter((r) => r.offered).length;
  const key = [...broken.map((b) => b.kind), ...mended.map((m) => `+${m.kind}`), ...(lost ? ['a check that did not finish'] : [])].join(',');
  if (!key) return open ? { close: `All ${total} log-ins work again.` } : {};
  if (open && KEY.exec(open.body ?? '')?.[1] === key) return {};
  const body = [
    ...(broken.length ? [`${broken.length} of ${total} log-ins didn’t work last night, after three tries each:`, '', ...broken.map((b) => `- **${b.name}**: ${b.said}`)] : []),
    ...(mended.length ? ['', 'Working again, and still marked coming soon in the Store:', '', ...mended.map((m) => `- **${m.name}**`)] : []),
    ...(lost ? ['', 'One of the checks didn’t finish, so there may be more. The run says why.'] : []),
    '',
    'This is about the company’s side more often than ours. If it stays broken, mark the app coming soon in `packages/server/src/connectors/catalog.ts` (`status: \'requested\'`, `blocker: \'vendor\'`).',
    '',
    `<!-- broken: ${key} -->`,
  ].join('\n').trim();
  return open ? { edit: body, say: 'This list changed overnight.' } : { create: body };
}

function main() {
  const files = process.argv.slice(2).filter((a) => !a.startsWith('--')).map((f) => (existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null));
  const real = process.argv.includes('--do-it');
  const repo = process.env.GITHUB_REPOSITORY ?? 'Lobstack-ai/app';
  const gh = (args, input) => execFileSync('gh', args, { encoding: 'utf8', ...(input ? { input } : {}) });
  /* Only the one this wrote: anybody can open an issue with the same name. */
  const open = JSON.parse(gh(['api', `repos/${repo}/issues?state=open&creator=github-actions%5Bbot%5D&per_page=100`])).find((i) => i.title === TITLE) ?? null;
  const what = decide(files, open);
  console.log(JSON.stringify({ open: open?.number ?? null, ...what }, null, 2));
  if (!real) return;
  const at = `repos/${repo}/issues`;
  const send = (path, method, data) => gh(['api', path, '-X', method, '--input', '-'], JSON.stringify(data));
  if (what.create) send(at, 'POST', { title: TITLE, body: what.create, assignees: [process.env.TELL].filter(Boolean) });
  if (what.edit) send(`${at}/${open.number}`, 'PATCH', { body: what.edit });
  if (what.say || what.close) send(`${at}/${open.number}/comments`, 'POST', { body: what.say ?? what.close });
  if (what.close) send(`${at}/${open.number}`, 'PATCH', { state: 'closed' });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
