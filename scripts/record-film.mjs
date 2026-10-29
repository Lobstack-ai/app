#!/usr/bin/env node
/**
 * The film on lobstack.ai/lob-bot: the product, taking a job, and nothing else.
 *
 *   node scripts/record-film.mjs
 *   node scripts/record-film.mjs --out=../lobstack/public/video
 *
 * ── WHAT THIS REPLACES, AND WHY ───────────────────────────────────────────
 *
 * The previous film was 48 seconds and 16 shots, and most of them were a room.
 * Generated interiors, a generated person at a laptop, the recording
 * perspective-warped onto the laptop's screen. Two frames make the case against
 * it on their own: at 0:09 the interface is a washed-out blur behind a glare
 * plate, and at 0:23 a generated woman is 60% of the frame while the product she
 * is smiling at is an illegible 4% of it.
 *
 * That second frame is the bigger problem. This product's own rule is that no AI
 * person may be presented as a real user, and a generated person smiling at a
 * laptop is the visual grammar of a testimonial whether or not a name is printed
 * under it. Nobody was named, and it still read as one.
 *
 * So: no rooms, no people, no audio, no plates. The frame is the application at
 * full bleed, doing a job, at the size the text can be read. Every pixel is the
 * real client driving the real protocol against a live daemon — the same
 * arrangement `record-flows.mjs` uses for the flow contact sheets, which is why
 * this script shares its boot, its process-group handling and its `say` helper.
 *
 * ── WHY THIS IS A RECORDING AND NOT A CSS LOOP ────────────────────────────
 *
 * The marketing page already animates the product's own DOM for the small
 * surfaces, and that is the right call there — crisp, themeable, 12KB. It cannot
 * do this one. What this film shows is a JOB: a request, a model working, a write
 * suspended for approval, the diff, the decision, the run finishing. That is a
 * sequence with real latency in it, driven by a real daemon, and a hand-written
 * loop of it would be a re-enactment — which is exactly the thing the page is not
 * allowed to ship.
 *
 * ── WHAT IS ON SCREEN, AND WHAT IS DELIBERATELY NOT ───────────────────────
 *
 * The SURFACES, not a conversation: the approval with its diff and its decision,
 * the routine on its clock, connectors, skills, and the spend ledger. Every one of
 * those is product STATE — rows this daemon really holds — rather than something a
 * model said.
 *
 * That distinction is the reason the film is shaped this way. The recording runs
 * on `--engine=mock`, whose replies say so out loud: "Mock engine, turn 1 … No
 * real model was called and nothing outside this process changed." That sentence
 * is exactly right — it is what stops a fixture from being mistaken for a model —
 * and it must not be softened to make a nicer film. So the film does not put a
 * model's words on screen at all. The mock is used only to PRODUCE the approval,
 * off camera, and what the camera sees is the approval itself.
 *
 * ── THE TAKE ──────────────────────────────────────────────────────────────
 *
 * A setup pass creates real state — a suspended write, a routine — and is then
 * trimmed off the front of the encode. What survives is one continuous shot of
 * roughly thirty seconds with no cuts in it. A cut is an edit, an edit is a claim
 * about what was left out, and the whole argument here is that nothing was.
 */

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const argv = process.argv.slice(2);
const flag = (name, fallback) => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};

const DAEMON_PORT = Number(flag('daemon-port', '8793'));
const DATA_DIR = flag('data-dir', '/tmp/harness-film');
const OUT = resolve(ROOT, flag('out', '../lobstack/public/video'));
const STAGE = '/tmp/lob-bot-film';
/* 1080p at deviceScaleFactor 1. A retina capture would be a 4K raster scaled
   back down in the browser, which is four times the bytes for a sharpness no
   16:9 card at 1320px can show. */
const VIEWPORT = { width: 1920, height: 1080 };

function loadChromium() {
  for (const id of ['playwright', '/opt/node-tools/node_modules/playwright/index.js']) {
    try {
      const mod = require(id);
      if (mod?.chromium) return mod.chromium;
    } catch {
      // try the next
    }
  }
  throw new Error('playwright is not installed. `pnpm add -D playwright` to record.');
}

/* Process-group ownership, for the reason spelled out at length in
   record-flows.mjs: `npx tsx` is three processes and killing the wrapper leaves
   a daemon holding the port and the old workspace. */
const children = [];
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

function run(command, args) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, { stdio: process.env.VERBOSE ? 'inherit' : 'ignore' });
    child.on('exit', (code) =>
      code === 0 ? resolvePromise() : reject(new Error(`${command} exited ${code}`)),
    );
    child.on('error', reject);
  });
}

let page;
let started = 0;
let trimAt = 0;
const settle = (ms) => page.waitForTimeout(ms);

/**
 * Require something to be on screen, and say what is missing if it is not.
 *
 * The film is only worth anything if the state behind it is real, and every way
 * this script can go wrong is silent: a selector that matches nothing, a form
 * that stayed disabled, a drawer that never closed. A recording is not a test and
 * has no assertions of its own, so these are it.
 */
async function expect(locator, what) {
  const ok = await locator
    .first()
    .waitFor({ state: 'visible', timeout: 15_000 })
    .then(() => true)
    .catch(() => false);
  if (!ok) throw new Error(`setup failed: could not find ${what}`);
}

/**
 * Open the rail's bottom menu if it is folded.
 *
 * Everything below Approvals lives behind a "More" disclosure now and is
 * UNMOUNTED when closed, which on a phone-width viewport is the default. Every
 * `nav()` below this line would miss.
 */
async function openRailFoot() {
  const toggle = page.locator('.rail-foot__toggle');
  if ((await toggle.count()) === 0) return;
  if ((await toggle.getAttribute('aria-expanded')) === 'true') return;
  await toggle.click();
  await settle(200);
}

/**
 * Move to a section in the rail.
 *
 * THIS USED TO SWALLOW BOTH FAILURE PATHS.
 *
 * `.catch(() => {})` on the fallback meant a label that matched nothing was
 * indistinguishable from a click that worked: the recorder carried on, filmed
 * whatever screen happened to be up, and exited 0. That is the third time a
 * silent recorder has produced a wrong film in this repo -- see
 * `tasks/lessons.md`. It throws now, and names what it could not find.
 */
async function nav(label) {
  await openRailFoot();
  const byRole = page.getByRole('button', { name: label }).first();
  if (await byRole.count()) {
    await byRole.click();
  } else {
    const byText = page.getByText(label, { exact: true }).first();
    if (!(await byText.count())) {
      throw new Error(
        `nav(${JSON.stringify(label)}) found nothing to click. ` +
          'If this row lives in the rail footer, it is behind the "More" fold.',
      );
    }
    await byText.click();
  }
  await settle(500);
}

/** Type into the composer and send, once the previous turn has actually ended. */
async function say(text) {
  await page
    .waitForFunction(
      () => {
        const el = document.querySelector('textarea');
        return el instanceof HTMLTextAreaElement && !el.disabled;
      },
      { timeout: 45_000 },
    )
    .catch(() => {});
  const box = page.locator('textarea').first();
  await box.click();
  /* Typed, not filled. `fill` sets the value in one frame and the film's first
     beat is somebody asking for something — a request that appears instantly
     reads as a screenshot rather than as a person. */
  await box.type(text, { delay: 34 });
  await settle(420);
  await box.press('Enter');
}

async function main() {
  const chromium = loadChromium();
  console.log(`\n  Recording the film — ${VIEWPORT.width}×${VIEWPORT.height}, no audio\n`);

  if (await waitFor(`http://127.0.0.1:${DAEMON_PORT}/healthz`, 1200)) {
    throw new Error(
      `something is already listening on ${DAEMON_PORT}. A recording must own its ` +
        `daemon, or it films that one's workspace instead of a fresh one.`,
    );
  }
  if (!existsSync(join(ROOT, 'packages/ui/dist/index.html'))) {
    throw new Error('Build the client first: pnpm --filter @harness/ui build');
  }

  rmSync(DATA_DIR, { recursive: true, force: true });
  rmSync(STAGE, { recursive: true, force: true });
  mkdirSync(STAGE, { recursive: true });
  mkdirSync(OUT, { recursive: true });

  /* The daemon serves the built client itself, so the film is of exactly the
     deployment a user gets: one origin, one port, no dev server in the middle. */
  start(
    'daemon',
    'npx',
    [
      'tsx',
      'src/main.ts',
      `--data-dir=${DATA_DIR}`,
      '--engine=mock',
      `--port=${DAEMON_PORT}`,
      `--ui-dir=${join(ROOT, 'packages/ui/dist')}`,
      // Development mode: the served page connects on loopback without the token.
      '--dev',
    ],
    join(ROOT, 'packages/server'),
  );
  if (!(await waitFor(`http://127.0.0.1:${DAEMON_PORT}/healthz`))) {
    throw new Error('the daemon did not start');
  }

  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const context = await browser.newContext({
    viewport: VIEWPORT,
    deviceScaleFactor: 1,
    colorScheme: 'dark',
    /* Playwright records the page itself rather than a compositor window, so
       there is no window chrome, no cursor and no desktop in the frame. */
    recordVideo: { dir: STAGE, size: VIEWPORT },
  });
  page = await context.newPage();

  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

  started = Date.now();
  await page.goto(`http://127.0.0.1:${DAEMON_PORT}/`, { waitUntil: 'networkidle' });
  await settle(1500);

  /* ── SETUP, trimmed off the front ──────────────────────────────────────
     Real state has to exist before there is anything to film. A write suspends
     a run and becomes a pending approval; a routine is created and armed.

     EVERY STEP IS VERIFIED, because the first take was not. The routine drawer's
     name field was never filled — the selector found an input outside the drawer
     — so `Create routine` stayed disabled, the click did nothing, and the drawer
     sat open over the entire film while the Routines section underneath it read
     "No routines yet." Thirty seconds of a modal covering an empty state, and
     nothing said a word. A recorder that does not check its own setup films
     whatever it happens to produce. */
  /* The app opens on Home now (2026-09-28), which has no composer. Open the
     first bot's thread the way a person would, from the Bots section of the
     rail, and say so loudly if there is none. */
  const firstBot = page
    .locator('.rail-section')
    .filter({ has: page.locator('.rail-section__title', { hasText: /^Bots$/ }) })
    .locator('.rail-row')
    .first();
  await expect(firstBot, 'an agent in the rail — the seed created none, so there is nobody to ask');
  await firstBot.click();
  await settle(900);

  await say('write this week’s gateway changes to notes.md');
  await settle(5200);

  await nav('Approvals');
  await expect(
    page.getByRole('button', { name: /^Approve$/ }).first(),
    'a pending approval — the write did not suspend, so there is nothing to film',
  );

  await nav('Schedules');
  const newRoutine = page.getByRole('button', { name: /New routine/i }).first();
  await expect(newRoutine, 'the New routine button');
  await newRoutine.click();
  await settle(800);

  /*
   * By placeholder, not by `input[type=text]`.
   *
   * The name field is `<input className="field" placeholder="Morning inbox sweep">`
   * with NO type attribute, so `input[type=text]` matches nothing — which is why
   * the first take left the name empty, left Create routine disabled, and filmed
   * an open drawer over "No routines yet." `record-flows.mjs` fills this field the
   * same wrong way, so its committed routine contact sheet has the same hole.
   */
  const drawer = page.locator('aside.drawer[role=dialog]').first();
  const scope = (await drawer.count()) ? drawer : page;
  await scope.getByPlaceholder('Morning inbox sweep').fill('Overnight log check');
  await scope
    .locator('textarea')
    .first()
    .fill('Read the overnight logs and list anything unusual. Say plainly if nothing is.');
  const weekday = scope.getByText(/weekday/i).first();
  if (await weekday.count()) await weekday.click().catch(() => {});
  await settle(400);

  const create = scope.getByRole('button', { name: /Create routine/i }).last();
  await expect(create, 'the Create routine button');
  if (await create.isDisabled().catch(() => false)) {
    throw new Error(
      'Create routine is disabled — the form did not accept what was typed into it. ' +
        'Filming now would record an open drawer over an empty list, which is what ' +
        'the first take did.',
    );
  }
  await create.click();
  await settle(1800);

  /* The drawer must be gone before the camera cares. */
  await page.keyboard.press('Escape').catch(() => {});
  await settle(500);
  await expect(
    page.getByText(/Overnight log check/).first(),
    'the routine that was just created — it is not in the list',
  );

  /* A skill, installed the way a person installs one: paste the SKILL.md.
     Filming the act rather than the shelf, because pasting text is the whole
     difference between a skill and a connector and it is the one thing a
     screenshot of a populated list cannot show.

     The slug matters. `store.skills.upsert` keys on slug, and a fresh workspace
     now seeds four starter skills -- so pasting `release-notes`, which this used
     to do, silently REPLACED a seeded row instead of adding one. The list length
     never changed, the assertion below still passed, and the shot would have been
     an install that installed nothing. Paste something the starter set does not
     contain, and check the count moved. */
  await nav('Skills');
  const before = await page.locator('.skill').count();
  const paste = page.locator('textarea').first();
  await expect(paste, 'the SKILL.md paste box');
  await paste.fill(
    [
      '---',
      'name: flaky-test',
      'description: "Decide whether a test that fails sometimes is the test or the code."',
      '---',
      '',
      '# A test that fails sometimes',
      '',
      'Given a test that has failed on unrelated changes, find out which it is.',
      '',
      '1. Re-run it alone, then with the suite. A failure only in the suite is',
      '   shared state, not the assertion.',
      '2. Look for a real clock, a real port, a real network call, or an order the',
      '   test did not set.',
      '3. Name the shared thing. A retry is not a diagnosis.',
      '4. Say plainly when it is the code and the test was right to be suspicious.',
    ].join('\n'),
  );
  await settle(400);
  const addSkill = page.getByRole('button', { name: /Add skill/i }).first();
  await expect(addSkill, 'the Add skill button');
  await addSkill.click();
  await settle(1800);
  await expect(page.getByText(/flaky-test/).first(), 'the skill that was just installed');
  if ((await page.locator('.skill').count()) <= before) {
    throw new Error(
      'the pasted skill replaced an existing row instead of adding one -- its slug ' +
        'collides with a starter skill in STARTER_SKILLS',
    );
  }

  /* ── THE FILM STARTS HERE ─────────────────────────────────────────────── */
  /* 0 — Home, where the app opens (2026-09-28): what is running, what needs
         you, what was written. The write set up above is already listed under
         "Needs you", so the film opens on the question before it opens on the
         diff. */
  await nav('Home');
  await settle(960);
  trimAt = Date.now() - started;
  await settle(4000);

  await nav('Approvals');
  await settle(960);

  /* 1 — the approval, and the diff it is asking about. */
  await settle(4160);
  const card = page.getByText(/notes\.md/).first();
  if (await card.count()) {
    await card.click().catch(() => {});
    await settle(4800);
  }

  /* 2 — the decision. This is the product. */
  await page
    .getByRole('button', { name: /^Approve$/ })
    .first()
    .click()
    .catch(() => {});
  await settle(3840);

  /* 3 — and the trail it leaves. */
  const history = page.getByText(/Recently decided|decided/i).first();
  if (await history.count()) {
    await history.click().catch(() => {});
    await settle(4160);
  }

  /* 4 — a routine on its clock, with its next run spelled out. */
  await nav('Schedules');
  await settle(4480);

  /* 5 — what it knows how to do. A skill is a folder of Markdown; installing one
         is pasting it. */
  await nav('Skills');
  await settle(4800);

  /* 6 — and what it cost, because the ledger is the argument.

     Connectors is NOT in this tour. Attaching one needs an OAuth round trip this
     recorder cannot make, so the screen is empty in a fresh workspace — and a
     film that visits an empty surface to claim the feature exists is the thing
     the last film was replaced for. The page says what the film shows. */
  await nav('Spend');
  await settle(5760);

  if (errors.length) {
    console.log(`\n  ! ${errors.length} console error(s) during the take:`);
    for (const e of errors.slice(0, 5)) console.log(`      ${e.slice(0, 160)}`);
  }

  await context.close(); // flushes the video
  await browser.close();

  const TRIM_MS = trimAt;
  const raw = readdirSync(STAGE).find((f) => f.endsWith('.webm'));
  if (!raw) throw new Error('playwright wrote no video');
  const src = join(STAGE, raw);

  console.log('\n  Encoding…');
  /*
   * Two encodes and a poster, from one master.
   *
   * VP9 first because the page lists it first and most browsers take it: better
   * quality per byte than h264 at this bitrate. H264 is the fallback that Safari
   * and older Chromium need. `-an` on both: the film has no audio track at all,
   * so the page's sound control has nothing to control and is gone with it.
   *
   * `-crf 34 -b:v 0` is constant-quality VP9. A UI recording is flat colour and
   * hard edges, which compresses far better than the generated footage this
   * replaces — that film was 5.2MB of mp4 for 48 seconds.
   */
  const webm = join(OUT, 'lob-bot-film.webm');
  const mp4 = join(OUT, 'lob-bot-film.mp4');
  const poster = join(OUT, 'lob-bot-film-poster.jpg');

  const trim = String(Math.max(0, TRIM_MS / 1000));
  console.log(`  trimming ${Number(trim).toFixed(1)}s of setup off the front`);
  await run('ffmpeg', [
    '-y', '-ss', trim, '-i', src, '-an',
    '-c:v', 'libvpx-vp9', '-crf', '34', '-b:v', '0', '-row-mt', '1',
    '-pix_fmt', 'yuv420p', webm,
  ]);
  await run('ffmpeg', [
    '-y', '-ss', trim, '-i', src, '-an',
    '-c:v', 'libx264', '-crf', '24', '-preset', 'slow', '-profile:v', 'high',
    '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4,
  ]);
  /* The poster is the approval with its diff open — the one frame that makes the
     case on its own. Not frame zero, which is Home, and not a moment later:
     the approval opens itself, so the diff is on screen from about +3s to +9s
     and the approve lands just after. Measured on the 2026-09-28 take; the
     previous +7 had drifted past the decision and shipped a poster of
     "Nothing needs you". */
  await run('ffmpeg', [
    '-y', '-ss', String(TRIM_MS / 1000 + 5.5), '-i', src,
    '-frames:v', '1', '-q:v', '3', poster,
  ]);

  console.log(`\n  ${webm}\n  ${mp4}\n  ${poster}\n`);
}

process.on('exit', stopAll);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(1));

main()
  .catch((e) => {
    console.error(`\n  ${e.message}\n`);
    process.exitCode = 1;
  })
  .finally(stopAll);
