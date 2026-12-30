#!/usr/bin/env node
/**
 * Record the product's UX flows as screenshot sequences.
 *
 * Not a test and not a demo reel: a regenerable record of what every flow
 * actually looks like, step by step, so a change that quietly ruins the middle
 * of the connector form is visible in a diff rather than discovered by a user.
 * Every frame is captured against a live daemon driving the real protocol --
 * nothing here is a mockup.
 *
 * Output lands in docs/flows/:
 *   <flow>/NN-step-name.png   one frame per step
 *   index.html                a contact sheet, openable in a browser
 *   README.md                 the same thing for GitHub
 *
 * Usage:
 *   node scripts/record-flows.mjs                  # dark, 1440x900
 *   node scripts/record-flows.mjs --theme=light
 *   node scripts/record-flows.mjs --mobile         # 390x844
 *   node scripts/record-flows.mjs --width=900      # any desktop width (and --height)
 *   node scripts/record-flows.mjs --only=connectors
 *
 * It starts and stops its own daemon and preview server, on ports that do not
 * collide with a development instance.
 */

import { spawn } from 'node:child_process';
import { mkdirSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/* ------------------------------------------------------------------ */
/* Options                                                             */
/* ------------------------------------------------------------------ */

const argv = process.argv.slice(2);
const flag = (name, fallback) => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const has = (name) => argv.includes(`--${name}`);

const THEME = flag('theme', 'dark');
const MOBILE = has('mobile');
const ONLY = flag('only', '');
const DAEMON_PORT = Number(flag('daemon-port', '8791'));
const DATA_DIR = flag('data-dir', '/tmp/harness-flows');
/* Widths other than the default are how "does it fit the window" gets
   answered: the app is used at its 900px minimum and on a 1920px monitor, and
   a layout that only ever gets photographed at 1440 is only known to work
   there. */
const WIDTH = Number(flag('width', '0')) || 0;
const VIEWPORT = MOBILE
  ? { width: 390, height: 844 }
  : { width: WIDTH || 1440, height: Number(flag('height', '0')) || (WIDTH >= 1920 ? 1080 : 900) };

/**
 * Each variant owns its own directory.
 *
 * The first version cleared `docs/flows` on every run, so recording the phone
 * pass deleted the desktop pass it was meant to sit beside. Variants are
 * separate records of the same product, not revisions of one another.
 */
const VARIANT = `${MOBILE ? 'mobile' : WIDTH ? `desktop-${WIDTH}` : 'desktop'}-${THEME}`;
const FLOWS_ROOT = join(ROOT, 'docs', 'flows');
const OUT = join(FLOWS_ROOT, VARIANT);

/* ------------------------------------------------------------------ */
/* Playwright                                                          */
/* ------------------------------------------------------------------ */

function loadChromium() {
  for (const id of ['playwright', '/opt/node-tools/node_modules/playwright/index.js']) {
    try {
      const mod = require(id);
      if (mod?.chromium) return mod.chromium;
    } catch {
      // try the next
    }
  }
  throw new Error(
    'playwright is not installed. `pnpm add -D playwright` (and a browser) to record flows.',
  );
}

/* ------------------------------------------------------------------ */
/* Servers                                                             */
/* ------------------------------------------------------------------ */

const children = [];

/*
 * OWN THE WHOLE TREE, BECAUSE WE ONLY EVER HELD THE WRAPPER.
 *
 * The daemon is started as `npx tsx src/main.ts`, which is three processes: the
 * npx shim, the tsx launcher, and the node that is actually the daemon. `start`
 * returned the first of those and `stopAll` killed it, so every recording —
 * including every successful one — left a live daemon behind on the port.
 *
 * What that did to the NEXT run is worth spelling out, because the symptom
 * pointed at the product rather than at a stray process. `rmSync(DATA_DIR)`
 * removed the directory from under the old daemon, which kept its open
 * database handle. `waitFor(/healthz)` then answered immediately — from the
 * OLD daemon — so the recording ran against the previous session's workspace,
 * whose bot had already spent its monthly budget. Four messages in, the
 * composer is disabled with "Sending is paused", and Playwright reports a
 * thirty-second timeout clicking a `<textarea disabled>`.
 *
 * `detached` puts each child in its own process group and a negative pid kills
 * that whole group, so the daemon goes when we do.
 */
function start(label, command, args, cwd) {
  const child = spawn(command, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  child.stdout.on('data', (d) => process.env.VERBOSE && console.log(`[${label}] ${d}`));
  child.stderr.on('data', (d) => process.env.VERBOSE && console.error(`[${label}] ${d}`));
  children.push(child);
  return child;
}

function stopAll() {
  for (const c of children) {
    try {
      // The group, not the leader. `kill` on the child alone leaves the tsx
      // launcher and the daemon it spawned running.
      process.kill(-c.pid, 'SIGKILL');
    } catch {
      try {
        c.kill('SIGKILL');
      } catch {
        // already gone
      }
    }
  }
}

async function waitFor(url, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(1500) });
      if (res.ok || res.status === 426 || res.status === 404) return true;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 350));
  }
  return false;
}

/* ------------------------------------------------------------------ */
/* Frame capture                                                       */
/* ------------------------------------------------------------------ */

const manifest = [];
let page;
let flowName = '';
let frameIndex = 0;

/** Capture one labelled frame of the current flow. */
async function shot(name, caption) {
  frameIndex += 1;
  const slug = `${String(frameIndex).padStart(2, '0')}-${name}`;
  const dir = join(OUT, flowName);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${slug}.png`);
  // Let any 180ms transition settle so nothing is captured mid-fade.
  await page.waitForTimeout(260);
  await page.screenshot({ path: file });
  manifest.push({ flow: flowName, step: frameIndex, name, caption, file: `${flowName}/${slug}.png` });
  console.log(`    ${String(frameIndex).padStart(2, '0')}. ${caption}`);
}

async function beginFlow(name, title, blurb) {
  // Leave the previous flow's surface behind. A drawer left open would sit on
  // top of the next flow's frames -- which is how the first recording ended up
  // documenting the connector catalogue underneath a routine editor.
  await page.keyboard.press('Escape').catch(() => {});
  await page.waitForTimeout(320);
  flowName = name;
  frameIndex = 0;
  manifest.push({ flow: name, title, blurb, heading: true });
  console.log(`\n  ${title}`);
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

/**
 * On a phone the rail is a slide-over, so everything in it -- bots, channels
 * and the section links -- is off-screen until the menu is opened. Every
 * navigation goes through here so the recorder does not have to care which
 * layout it is driving.
 */
const openRail = async () => {
  if (!MOBILE) return;
  const menu = page.getByRole('button', { name: /menu|navigation|open/i }).first();
  if (await menu.count()) {
    await menu.click().catch(() => {});
    await page.waitForTimeout(420);
  }
};

/**
 * The rail's bottom menu folds, and on a phone it starts folded -- which is
 * exactly the viewport this recorder shoots. Everything below Approvals is
 * unmounted behind "More" until this runs, so without it `nav('Connectors')`
 * clicks nothing and the shot is of whatever screen was already up.
 */
const openRailFoot = async () => {
  const toggle = page.locator('.rail-foot__toggle');
  if (!(await toggle.count())) return;
  if ((await toggle.getAttribute('aria-expanded')) === 'true') return;
  await toggle.click();
  await page.waitForTimeout(200);
};

const nav = async (label) => {
  await openRail();
  await openRailFoot();
  const byRole = page.getByRole('button', { name: label }).first();
  if (await byRole.count()) {
    await byRole.click();
  } else {
    const byText = page.getByText(label, { exact: true }).first();
    /* Was `.catch(() => {})` on both paths, so a label that matched nothing
       shot the wrong screen and exited 0. */
    if (!(await byText.count())) throw new Error(`nav(${JSON.stringify(label)}) found nothing to click.`);
    await byText.click();
  }
  await page.waitForTimeout(450);
};

const say = async (text) => {
  // The composer is disabled while a run is in flight ("Sending is paused"),
  // so wait for the previous turn to actually finish rather than racing it.
  // Without this the recorder passes on a fast desktop pass and times out on
  // the slower phone one, which is a flaky recording, not a flaky product.
  const box = page.locator('textarea').first();
  await page
    .waitForFunction(
      () => {
        const el = document.querySelector('textarea');
        return el instanceof HTMLTextAreaElement && !el.disabled;
      },
      { timeout: 45_000 },
    )
    .catch(() => {});
  await box.click();
  await box.fill(text);
  await box.press('Enter');
};

const settle = (ms = 1600) => page.waitForTimeout(ms);

/* ------------------------------------------------------------------ */
/* The flows                                                           */
/* ------------------------------------------------------------------ */

async function flowConversation() {
  await beginFlow(
    'conversation',
    'Conversation and approval',
    'The core loop: ask an agent for something, watch it work, decide when it wants to change the world.',
  );

  await shot('empty-thread', 'A fresh thread. The composer is the only thing asking for attention.');

  await say('Look up when the next release ships');
  await settle(2400);
  await shot('streaming', 'The reply streams in. The run collapses to one quiet line beneath it.');

  await page.getByText(/Done ·/).first().click().catch(() => {});
  await settle(600);
  await shot('run-trace', 'Expanded: the step trace, with the model and cost of each step.');

  await say('write the summary to notes.md');
  await settle(2600);
  await shot('approval-pending', 'A write suspends the run. The card shows the exact diff.');

  await page.getByRole('button', { name: /^Approve$/ }).first().click();
  await settle(2400);
  await shot('approved', 'Approved: the call is released and the run finishes.');

  await say('delete the stale records');
  await settle(2600);
  await page.getByRole('button', { name: /^Deny$/ }).first().click();
  await settle(500);
  await shot('deny-reason', 'Denying asks for a reason, because the agent reads it.');

  const reason = page.locator('textarea, input[type=text]').last();
  await reason.fill('Not without a backup first.').catch(() => {});
  await page.getByRole('button', { name: /Deny|Confirm/ }).last().click().catch(() => {});
  await settle(2200);
  await shot('denied', 'The run still finishes. A denial is an instruction, not a crash.');
}

async function flowApprovals() {
  await beginFlow(
    'approvals',
    'Approvals',
    'The triage surface. This is the screen someone opens at 6am on a phone.',
  );

  await nav('Approvals');
  await shot('inbox', 'Pending decisions across every agent, grouped and newest first.');

  const history = page.getByText(/Recently decided|decided/i).first();
  if (await history.count()) {
    await history.click().catch(() => {});
    await settle(500);
    await shot('history', 'The audit trail: what was allowed, what was refused, and when.');
  }
}

async function flowRoutines() {
  await beginFlow(
    'routines',
    'Schedules',
    'Turning something that worked once into something that runs on a schedule.',
  );

  await nav('Schedules');
  await shot('list', 'Schedules, each with its agent, its schedule in plain English, and its next run.');

  const create = page.getByRole('button', { name: /New routine/i }).first();
  if (await create.count()) {
    await create.click();
    await settle(600);
    await shot('editor-empty', 'The editor: name, agent, instruction, schedule, tools.');

    const nameField = page.locator('input[type=text]').first();
    await nameField.fill('Overnight log check').catch(() => {});
    const instruction = page.locator('textarea').first();
    await instruction
      .fill('Read the overnight logs and list anything unusual. Say plainly if nothing is.')
      .catch(() => {});
    await settle(300);
    await shot('editor-filled', 'Filled in. The schedule builder writes the cron for you.');

    const weekday = page.getByText(/weekday/i).first();
    if (await weekday.count()) {
      await weekday.click().catch(() => {});
      await settle(500);
      await shot('schedule', 'A preset writes the expression, and the next run is spelled out.');
    }

    const submit = page.getByRole('button', { name: /Create routine/i }).last();
    if (await submit.count()) {
      await submit.click().catch(() => {});
      await settle(1400);
      await shot('created', 'Created and armed. The row shows when it will next fire.');
    }
  }
}

async function flowConnectors() {
  await beginFlow(
    'connectors',
    'Connectors',
    'How an agent reaches the world. Every one is an MCP server; secrets never touch the database.',
  );

  await nav('Connectors');
  await settle(500);
  await shot('catalogue', 'What is installed, and everything available to add.');

  const files = page.getByText('Files', { exact: true }).first();
  if (await files.count()) {
    await files.click().catch(() => {});
    await settle(700);
    await shot('add-form', 'The form is generated from the connector definition.');

    const folder = page.locator('input[type=text]').last();
    await folder.fill(DATA_DIR).catch(() => {});
    await settle(300);
    await shot('add-filled', 'A folder chosen. The agent can see nothing outside it.');

    const submit = page.getByRole('button', { name: /Add|Connect|Save/i }).last();
    if (await submit.count()) {
      await submit.click().catch(() => {});
      await settle(1800);
      await shot('added', 'Added, tested automatically, and the verdict shown inline.');
    }
  }

  const github = page.getByText('GitHub', { exact: true }).first();
  if (await github.count()) {
    await github.click().catch(() => {});
    await settle(700);
    await shot('secret-field', 'A secret field says where the value goes: the OS credential store.');
  }
}

async function flowSpend() {
  await beginFlow(
    'spend',
    'Spend',
    'You are paying for the tokens, so the product tells you what it is costing.',
  );
  await nav('Spend');
  await shot('spend', 'Month to date, by agent and by model, with per-agent budgets.');
}

async function flowSettings() {
  await beginFlow('settings', 'Settings', 'Five parts, one at a time: the workspace, the engine, memory, where it runs, and the version.');
  await nav('Settings');
  await shot('general', 'General: the name and the colour scheme, and nothing else.');
  const tab = async (label) => {
    await page.locator('.settings__tab', { hasText: label }).first().click();
    await settle(450);
  };
  await tab('AI Account');
  await shot('engine', 'The engine: who answers your agents, and the prices Spend is worked out from.');
  await tab('Memory');
  await shot('memory', 'What every agent is told on every turn, and the budget for it.');
  await tab('Where It Runs');
  await shot('runs', 'This computer or a server, and where the data lives, in words.');
  await tab('About');
  await shot('about', 'The version, said out loud.');
}

async function flowBot() {
  await beginFlow(
    'bot',
    'An agent, and whether it can work',
    'A new conversation opens on who the agent is, what it can do, and what to ask. Its profile starts with what is stopping it.',
  );
  await openRail();
  // Triage: no earlier flow has talked to it, so its DM opens on the intro.
  await page.getByText('Triage', { exact: true }).first().click();
  await settle(900);
  await shot('intro', 'A new conversation: what this agent can do, from how it is actually set up, and things to ask it.');
  await page.getByRole('button', { name: /^Edit$/ }).first().click();
  await settle(700);
  await shot('profile', 'The profile opens on readiness: every gap, with the one button that fixes it.');
  await page.locator('.identity__face').first().click();
  await settle(400);
  await page.locator('.avpick__choice[aria-label="Fox"]').first().click();
  await settle(300);
  await shot('avatar', 'A face of its own: 24 characters, or upload a picture. It saves with the rest of the profile.');
  await page.getByRole('button', { name: /^Save changes$/ }).first().click();
  await settle(500);
  const model = page.locator('#bot-model .sel').first();
  await model.scrollIntoViewIfNeeded();
  await model.click();
  await settle(400);
  await shot('model-picker', 'A dropdown of our own: rounded, a tick on the choice, and a filter once the list is long.');
  await page.keyboard.type('gpt');
  await settle(300);
  await shot('model-filter', 'Typing narrows the list; the arrows walk what is left.');
  await page.keyboard.press('Escape');
}

async function flowRepository() {
  await beginFlow(
    'repository',
    'Adding a repository',
    'One box. Paste a link, owner/repo, a git@ address or a folder; it shows what it understood and checks it before you add it.',
  );
  await openRail();
  await page.getByText('Ops', { exact: true }).first().click();
  await settle(900);
  await page.locator('.thread-head__chip--repo').first().click();
  await settle(700);
  await shot('empty', 'One box, with examples of what it takes.');
  const box = page.locator('.paste__input').first();
  await box.fill('https://github.com/octocat/Hello-World');
  await settle(2600);
  await shot('found', 'Understood as owner / repository, checked against GitHub, default branch read from it.');
  await box.fill('git@github.com:lobstack-ai/a-private-repository-that-is-not-there.git');
  await settle(2800);
  await shot('needs-access', 'An ssh address is read as https; private, so it asks for access, and only then.');
  await box.fill('github.com/octocat');
  await settle(400);
  await shot('invalid', 'Not one repository: said in a sentence, before anything is fetched.');
}

async function flowDocuments() {
  await beginFlow(
    'documents',
    'Documents',
    'An agent delivers a report as a typeset page and a Word file; any page prints to PDF.',
  );
  await openRail();
  await page.getByText('Research', { exact: true }).first().click();
  await settle(700);
  const doc = JSON.stringify({ title: 'Competitive landscape', markdown: DOC_SAMPLE });
  await say(`use:post_document ${doc}`);
  await settle(1800);
  const approve = page.getByRole('button', { name: /^Approve$/ }).first();
  if (await approve.count()) {
    await approve.click();
    await settle(2200);
  }
  await shot('delivered', 'The page and the Word file, posted under the reply.');
  await page.locator('.msg-art', { hasText: 'competitive-landscape.md' }).first().click();
  await settle(900);
  await shot('document', 'Opened as a document: a real type scale, tables that read as tables, and a PDF button.');
  await page.locator('.artv__body').first().evaluate((el) => el.scrollBy(0, 700));
  await settle(300);
  await shot('document-lower', 'Lists that nest and number, a callout quote, task boxes, code.');
  await page.getByRole('radio', { name: 'Markdown' }).click();
  await settle(300);
  await shot('source', 'The source, one click away.');
  await page.keyboard.press('Escape');
}

async function flowHome() {
  await beginFlow(
    'home',
    'Home',
    'Where the app opens: what needs you, what is running, what happened while you were away, and what got written.',
  );
  await nav('Home');
  await settle(900);
  await shot('home', 'Home. Needs you first, then live runs, then the last day, with documents beside them.');
  const tryBrief = page.getByRole('button', { name: /Try: write a one-page brief/ }).first();
  if (await tryBrief.count()) {
    await shot('getting-started', 'A new workspace: setup is not done until an agent has finished a real task.');
    await tryBrief.click();
    await settle(900);
    await shot('try-brief', 'The task opens in the agent’s conversation, written out and ready to send.');
  }
}

async function flowLibrary() {
  await beginFlow(
    'library',
    'Library',
    'Every document any agent has written, searchable, with the versions a rewrite leaves behind.',
  );
  // Two drafts of the same report, so the library has a history to show.
  await openRail();
  await page.getByText('Research', { exact: true }).first().click();
  await settle(700);
  for (const note of ['First draft.', 'Second draft, after the offsite.']) {
    const doc = JSON.stringify({ title: 'Quarterly plan', markdown: `# Quarterly plan\n\n${note}\n\n## Goals\n\n- Ship the library\n- Ship sign-in` });
    await say(`use:post_document ${doc}`);
    await settle(1800);
    const approve = page.getByRole('button', { name: /^Approve$/ }).first();
    if (await approve.count()) {
      await approve.click();
      await settle(1800);
    }
  }
  await nav('Library');
  await settle(900);
  await shot('library', 'The library: documents newest first, each with the agent and conversation that made it.');
  await page.locator('.lib__name', { hasText: 'quarterly-plan.md' }).first().click();
  await settle(900);
  await page.locator('.artv__versions').first().click().catch(() => {});
  await settle(400);
  await shot('versions', 'A rewritten document keeps its earlier versions, one menu away.');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
}

const DOC_SAMPLE = "# Competitive landscape: AI agent workspaces\n\nA one-page brief for the leadership offsite. **Bottom line:** Lobstack's advantage is that agents do real work on your own machine, with every action approved and priced.\n\n## Who we compete with\n\n| Product | Where it runs | Pricing | Strength |\n|:--|:--|--:|:--|\n| Lobstack | Your computer | $0 + model cost | Real tools, approvals |\n| Hosted agent A | Their cloud | $30 / seat | Polish |\n| Hosted agent B | Their cloud | $20 / seat | Integrations |\n\n## What we heard from customers\n\n1. **Trust is the purchase decision.** Every buyer asked who sees their data.\n   - Local-first answers this in one sentence.\n   - Approvals make the demo land.\n2. **Setup time kills trials.** Anything over ten minutes loses half.\n\n> \"I don't need another chat window. I need something that finishes the task.\" \u2014 design partner\n\n## Next steps\n\n- [x] Ship document export\n- [ ] Publish the comparison page\n- [ ] Book three reference calls\n\n```bash\npnpm verify && git tag v0.7.0\n```\n\n---\n\nPrepared by Research. Sources: [pricing pages](https://example.com), customer interviews.";

const FLOWS = {
  conversation: flowConversation,
  approvals: flowApprovals,
  routines: flowRoutines,
  connectors: flowConnectors,
  spend: flowSpend,
  settings: flowSettings,
  bot: flowBot,
  repository: flowRepository,
  documents: flowDocuments,
  library: flowLibrary,
  home: flowHome,
};

/* ------------------------------------------------------------------ */
/* Contact sheet                                                       */
/* ------------------------------------------------------------------ */

function writeIndex() {
  const flows = [];
  for (const entry of manifest) {
    if (entry.heading) flows.push({ ...entry, frames: [] });
    else flows.at(-1)?.frames.push(entry);
  }

  const html = `<!doctype html>
<meta charset="utf-8">
<title>UX flows</title>
<style>
  :root { color-scheme: dark; --bg:#0c0c0e; --surface:#141416; --text:#ededee;
          --muted:#a0a0a8; --faint:#6b6b74; --line:rgba(255,255,255,.07); }
  body { margin:0; background:var(--bg); color:var(--text); font:15px/1.6 ui-sans-serif,system-ui,sans-serif; }
  main { max-width: 1100px; margin: 0 auto; padding: 56px 24px 96px; }
  h1 { font-size: 30px; letter-spacing:-.02em; margin:0 0 8px; }
  .lede { color: var(--muted); max-width: 46rem; margin: 0 0 12px; }
  .meta { color: var(--faint); font-size: 12.5px; margin: 0 0 56px; }
  section { margin: 0 0 72px; }
  h2 { font-size: 22px; margin: 0 0 6px; }
  .blurb { color: var(--muted); max-width: 46rem; margin: 0 0 28px; }
  figure { margin: 0 0 32px; }
  img { width:100%; display:block; border-radius:10px; border:1px solid var(--line); background:var(--surface); }
  figcaption { color: var(--muted); font-size:13.5px; margin-top:10px; display:flex; gap:10px; }
  .n { color: var(--faint); font-variant-numeric: tabular-nums; flex:none; }
  nav { display:flex; flex-wrap:wrap; gap:8px; margin: 0 0 48px; }
  nav a { color: var(--muted); text-decoration:none; font-size:13.5px;
          border:1px solid var(--line); padding:5px 12px; border-radius:999px; }
  nav a:hover { color: var(--text); }
</style>
<main>
  <h1>UX flows</h1>
  <p class="lede">Every screen of the product, captured step by step against a running daemon.
     Nothing here is a mockup — each frame is the real client driving the real protocol.</p>
  <p class="meta">${VIEWPORT.width}×${VIEWPORT.height} · ${THEME} · regenerate with
     <code>node scripts/record-flows.mjs</code></p>
  <nav>${flows.map((f) => `<a href="#${f.flow}">${f.title}</a>`).join('')}</nav>
  ${flows
    .map(
      (f) => `<section id="${f.flow}">
    <h2>${f.title}</h2>
    <p class="blurb">${f.blurb}</p>
    ${f.frames
      .map(
        (fr) => `<figure>
      <img src="${fr.file}" alt="${fr.caption}" loading="lazy">
      <figcaption><span class="n">${String(fr.step).padStart(2, '0')}</span><span>${fr.caption}</span></figcaption>
    </figure>`,
      )
      .join('\n    ')}
  </section>`,
    )
    .join('\n  ')}
</main>`;

  writeFileSync(join(OUT, 'index.html'), html);

  const md = `# UX flows

Every screen of the product, captured step by step against a running daemon.
Nothing here is a mockup — each frame is the real client driving the real
protocol. Captured at ${VIEWPORT.width}×${VIEWPORT.height} in ${THEME} mode.

Regenerate with:

\`\`\`bash
node scripts/record-flows.mjs                 # dark, desktop
node scripts/record-flows.mjs --theme=light
node scripts/record-flows.mjs --mobile
\`\`\`

${flows
  .map(
    (f) => `## ${f.title}

${f.blurb}

${f.frames
  .map((fr) => `**${String(fr.step).padStart(2, '0')}. ${fr.caption}**\n\n![${fr.caption}](./${fr.file})`)
  .join('\n\n')}`,
  )
  .join('\n\n')}
`;
  writeFileSync(join(OUT, 'README.md'), md);
}

/** A top-level index listing whatever variants have been recorded. */
function writeRootIndex() {
  const variants = readdirSync(FLOWS_ROOT, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();

  const label = (v) => {
    const [form, theme] = v.split('-');
    return `${form === 'mobile' ? 'Phone' : 'Desktop'} · ${theme}`;
  };

  writeFileSync(
    join(FLOWS_ROOT, 'README.md'),
    `# UX flows

Every screen of the product, captured step by step against a running daemon.
Nothing here is a mockup: each frame is the real client driving the real
protocol, with the daemon serving the client from a single origin exactly as the
container does.

${variants.map((v) => `- [${label(v)}](./${v}/README.md)`).join('\n')}

Regenerate:

\`\`\`bash
pnpm --filter @harness/ui build
node scripts/record-flows.mjs                                  # desktop, dark
node scripts/record-flows.mjs --theme=light
node scripts/record-flows.mjs --mobile --only=conversation,approvals
\`\`\`
`,
  );
}

/* ------------------------------------------------------------------ */
/* Main                                                                */
/* ------------------------------------------------------------------ */

async function main() {
  const chromium = loadChromium();

  console.log(`\n  Recording UX flows — ${VIEWPORT.width}×${VIEWPORT.height}, ${THEME}\n`);

  /*
   * Refuse to record against a daemon we did not start.
   *
   * `waitFor` below cannot tell ours from somebody else's, so without this a
   * leftover daemon — or a developer's own instance on this port — is silently
   * adopted, and the recording is of whatever state that one is in. Better to
   * stop and say which port, than to write twenty-three frames of the wrong
   * workspace into docs/.
   */
  if (await waitFor(`http://127.0.0.1:${DAEMON_PORT}/healthz`, 1200)) {
    throw new Error(
      `something is already listening on ${DAEMON_PORT}. Stop it first — a recording ` +
        `must own its daemon, or it captures that one's workspace instead of a fresh one.`,
    );
  }

  rmSync(DATA_DIR, { recursive: true, force: true });
  // Only this variant's frames -- never a sibling's.
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });

  // A built client is what the daemon serves and what a user sees.
  if (!existsSync(join(ROOT, 'packages/ui/dist/index.html'))) {
    throw new Error('Build the client first: pnpm --filter @harness/ui build');
  }

  // The daemon serves the client itself, so the recording runs against exactly
  // the deployment a user gets from `docker compose up`: one origin, one port,
  // no separate dev server whose origin the socket would then have to trust.
  start('daemon', 'npx', [
    'tsx', 'src/main.ts',
    `--data-dir=${DATA_DIR}`,
    '--engine=mock',
    `--port=${DAEMON_PORT}`,
    `--ui-dir=${join(ROOT, 'packages/ui/dist')}`,
    // Development mode: the served page connects on loopback without the token.
    '--dev',
  ], join(ROOT, 'packages/server'));

  if (!(await waitFor(`http://127.0.0.1:${DAEMON_PORT}/healthz`))) {
    throw new Error('the daemon did not start');
  }

  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const context = await browser.newContext({
    viewport: VIEWPORT,
    deviceScaleFactor: 2,
    colorScheme: THEME === 'light' ? 'light' : 'dark',
    isMobile: MOBILE,
    hasTouch: MOBILE,
  });
  page = await context.newPage();

  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

  await page.goto(`http://127.0.0.1:${DAEMON_PORT}/`, { waitUntil: 'networkidle' });
  await settle(1800);

  // Every flow starts from a bot's thread.
  await nav('Research');
  await settle(900);

  const chosen = ONLY ? ONLY.split(',') : Object.keys(FLOWS);
  for (const name of chosen) {
    const fn = FLOWS[name];
    if (!fn) {
      console.warn(`  (no flow named "${name}")`);
      continue;
    }
    await fn();
  }

  writeIndex();
  writeRootIndex();
  await browser.close();

  const frames = manifest.filter((m) => !m.heading).length;
  console.log(`\n  ${frames} frames in ${chosen.length} flows -> docs/flows/${VARIANT}/index.html`);
  if (errors.length) {
    console.log(`\n  ${errors.length} console error(s) during recording:`);
    for (const e of [...new Set(errors)].slice(0, 5)) console.log(`    ${e}`);
  } else {
    console.log('  No console errors.\n');
  }
}

main()
  .then(() => {
    stopAll();
    process.exit(0);
  })
  .catch((err) => {
    console.error(`\n  Recording failed: ${err?.message ?? err}\n`);
    stopAll();
    process.exit(1);
  });
