import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { LOB_JOBS, LOB_TIPS, autoAvatar, botTemplate, type Bot } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { LOB_STATE_IMAGES, LobMascot, faceImage } from './avatars.js';
import { BotSigil, DONE_MS, monogram, settles } from './Sigil.js';
import { AvatarPicker } from './AvatarPicker.js';

const here = (f: string): string => fileURLToPath(new URL(f, import.meta.url));
const css = (f: string): string => readFileSync(here(f), 'utf8');
const PUBLIC = here('../../public');

function bot(patch: Partial<Bot> = {}): Bot {
  return {
    id: 'bot_a',
    workspaceId: 'ws',
    name: 'Ada',
    role: 'writes things',
    systemPrompt: '',
    profileMd: '',
    modelPolicy: { primary: 'claude-sonnet-5', light: 'gpt-5.6-luna' },
    connectorIds: [],
    skillIds: [],
    approvalPolicy: 'ask_on_write',
    budgetUsd: 20,
    repoId: null,
    billTo: null,
    avatar: null,
    archived: false,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...patch,
  };
}

/** A face as the app draws it: the bot read from the app state by id. */
function face(b: Bot, props: { size?: number; name?: string } = {}): string {
  const store = new Store();
  const transport = new FixtureTransport();
  store.set({ bots: [b] });
  return renderToStaticMarkup(
    <RuntimeProvider runtime={{ store, actions: new Actions(store, transport), transport }}>
      <BotSigil id={b.id} name={props.name ?? b.name} size={props.size ?? 22} />
    </RuntimeProvider>,
  );
}

const faceOf = (html: string): string | undefined => /data-face="([a-z]+)"/.exec(html)?.[1];

describe('the Lob-family pictures', () => {
  it('has a 128px picture for every face, and 256px for the ones Lob wears big', () => {
    for (const t of LOB_TIPS) {
      expect(existsSync(join(PUBLIC, 'avatars/tips', `${t.id}.webp`)), t.id).toBe(true);
      expect(existsSync(join(PUBLIC, 'avatars/tips', `${t.id}@2x.webp`)), t.id).toBe(true);
    }
    for (const j of LOB_JOBS) expect(existsSync(join(PUBLIC, 'avatars/jobs', `${j.id}.webp`)), j.id).toBe(true);
    for (const s of LOB_STATE_IMAGES) {
      expect(existsSync(join(PUBLIC, 'avatars/states', `${s}.webp`)), s).toBe(true);
      expect(existsSync(join(PUBLIC, 'avatars/states', `${s}@2x.webp`)), s).toBe(true);
    }
    // Every path the component writes is one of those files.
    for (const id of [...LOB_TIPS, ...LOB_JOBS].map((f) => f.id)) {
      expect(existsSync(join(PUBLIC, faceImage(id).src)), id).toBe(true);
    }
  });

  it('stays small: under 400KB together', () => {
    let total = 0;
    for (const dir of ['tips', 'jobs', 'states']) {
      for (const f of readdirSync(join(PUBLIC, 'avatars', dir))) total += statSync(join(PUBLIC, 'avatars', dir, f)).size;
    }
    expect(total).toBeLessThan(400 * 1024);
  });

  it('leaves the app icon and the brand mark alone', () => {
    expect(existsSync(join(PUBLIC, 'icon.png'))).toBe(true);
    expect(existsSync(join(PUBLIC, 'brand/lobbot-mark-128.png'))).toBe(true);
  });
});

describe('an agent’s face', () => {
  it('is Lob with the tip its id lands on, a fixed square that cannot shift as it loads', () => {
    const html = renderToStaticMarkup(<BotSigil id="bot_a" name="Ada" size={22} />);
    expect(faceOf(html)).toBe(autoAvatar('bot_a'));
    expect(html).toContain('style="width:22px;height:22px"');
    expect(html).toContain('width="22" height="22"');
    expect(html).toContain(`src="/avatars/tips/${autoAvatar('bot_a')}.webp"`);
    // Crisp at 2x: the browser picks the 256px picture when it needs it.
    expect(html).toMatch(/srcSet="[^"]*128w, [^"]*@2x\.webp 256w" sizes="22px"/);
    expect(html).toContain('aria-label="Ada"');
  });

  it('is the same face everywhere for the same agent, and survives a rename', () => {
    const a = face(bot());
    const b = face(bot({ name: 'Grace' }));
    expect(faceOf(a)).toBe(faceOf(b));
    expect(faceOf(face(bot(), { size: 40 }))).toBe(faceOf(a));
    expect(faceOf(renderToStaticMarkup(<BotSigil id="bot_a" name="Someone else" />))).toBe(faceOf(a));
  });

  it('wears what the person picked, an old colour mapped onto its tip', () => {
    expect(faceOf(face(bot({ avatar: 'stock:heart' })))).toBe('heart');
    expect(faceOf(face(bot({ avatar: 'stock:blue' })))).toBe('star');
  });

  it('is dressed for the job when a job template made it', () => {
    expect(faceOf(face(bot({ avatar: 'stock:headset' })))).toBe('headset');
    expect(faceOf(face(bot({ role: botTemplate('counsel')!.role })))).toBe('glasses');
    const html = face(bot({ avatar: 'stock:eyeshade' }));
    expect(html).toContain('src="/avatars/jobs/eyeshade.webp"');
    // Not by name: an agent called Help Desk with its own role is an ordinary agent.
    expect(faceOf(face(bot({ name: 'Help Desk', role: 'my own thing' })))).toBe(autoAvatar('bot_a'));
  });

  it('never puts Lob on an outside agent: its initials on a plain tile', () => {
    for (const model of ['acp:claude-code', 'acp:codex', 'acp:some-new-agent']) {
      const html = face(bot({ name: 'Claude Code', modelPolicy: { primary: model, light: 'gpt-5.6-luna' }, avatar: 'stock:star' }));
      expect(html).toContain('sigil--outside');
      expect(html).not.toContain('/avatars/');
      expect(html).toContain('>CC<');
    }
    expect(face(bot({ name: 'Codex', modelPolicy: { primary: 'acp:codex', light: 'x' } }), { size: 14 })).toContain('>C<');
    const tile = css('./sigil.css').slice(css('./sigil.css').indexOf('.sigil--letters {'));
    expect(tile).toMatch(/background: var\(--surface-active\)/);
    expect(tile).toMatch(/font-family: var\(--font\)/);
  });

  it('shows an uploaded image, and the default face for anything it cannot read', () => {
    const png = `data:image/png;base64,${btoa(String.fromCharCode(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))}`;
    expect(renderToStaticMarkup(<BotSigil id="bot_a" name="Ada" avatar={png} />)).toContain(`src="${png}"`);
    const junk = renderToStaticMarkup(<BotSigil id="bot_a" name="Ada" avatar="AB" />);
    expect(faceOf(junk)).toBe(autoAvatar('bot_a'));
  });

  it('says a state with the sidebar’s presence dot and the words, never by changing the face', () => {
    const still = renderToStaticMarkup(<BotSigil id="bot_a" name="Ada" />);
    expect(still).not.toContain('data-lob');
    expect(still).not.toContain('sigil__pip');
    for (const [state, pip, words] of [
      ['working', 'working', 'working'],
      ['waiting', 'needs_you', 'waiting on you'],
      ['stuck', 'stuck', 'stuck'],
    ] as const) {
      const html = renderToStaticMarkup(<BotSigil id="bot_a" name="Ada" state={state} />);
      expect(html).toContain(`data-lob="${state}"`);
      expect(html).toContain(`class="sigil__pip pip pip--${pip}"`);
      expect(html).toContain(`aria-label="Ada, ${words}"`);
      expect(faceOf(html)).toBe(faceOf(still));
    }
  });

  it('keeps status colours to their meanings: no gold, no red, no colour literal', () => {
    const sigil = css('./sigil.css');
    expect(sigil).not.toMatch(/--yes|--danger|--warn/);
    expect(sigil.replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  });

  it('is a neutral placeholder with nothing to go on, and falls back to the name with no id', () => {
    expect(renderToStaticMarkup(<BotSigil />)).toContain('sigil--blank');
    expect(faceOf(renderToStaticMarkup(<BotSigil name="Ada" />))).toBeTruthy();
  });

  it('renders outside the app without a runtime', () => {
    expect(() => renderToStaticMarkup(<BotSigil id="bot_a" name="Ada" />)).not.toThrow();
  });

  it('keeps the letter for when a picture fails', () => {
    expect(monogram('  ✦ ')).toBeNull();
    expect(monogram('Ünder')).toBe('Ü');
  });
});

describe('Lob himself', () => {
  it('has a picture for each state, by the eyes: working, waiting on you, idle, done', () => {
    const working = renderToStaticMarkup(<LobMascot state="working" />);
    const waiting = renderToStaticMarkup(<LobMascot state="waiting" />);
    const idle = renderToStaticMarkup(<LobMascot expression="idle" />);
    const done = renderToStaticMarkup(<LobMascot expression="happy" />);
    expect(working).toContain('/avatars/states/working.webp');
    expect(waiting).toContain('/avatars/states/waiting-on-you.webp');
    expect(idle).toContain('/avatars/states/idle.webp');
    expect(done).toContain('/avatars/states/done.webp');
    // Stuck is never red: he rests, and the words say it.
    expect(renderToStaticMarkup(<LobMascot state="stuck" />)).toContain('/avatars/states/idle.webp');
  });

  it('is the teal sphere at rest, or a teammate’s tip on the welcome', () => {
    const def = renderToStaticMarkup(<LobMascot />);
    expect(def).toContain('aria-label="Lob, the Lobstack mascot"');
    expect(def).toContain('/avatars/tips/sphere.webp');
    expect(renderToStaticMarkup(<LobMascot face="star" />)).toContain('/avatars/tips/star.webp');
    expect(renderToStaticMarkup(<LobMascot label="" />)).toContain('aria-hidden="true"');
  });
});

describe('the picture picker', () => {
  const pick = (props: Partial<Parameters<typeof AvatarPicker>[0]> = {}): string =>
    renderToStaticMarkup(<AvatarPicker botId="bot_a" name="Ada" value={null} onChange={() => undefined} {...props} />);

  it('offers the twelve tips, the automatic one as Automatic, and no job faces', () => {
    const html = pick();
    const faces = [...html.matchAll(/data-face="([a-z]+)"/g)].map((m) => m[1]);
    expect(faces).toHaveLength(12);
    expect(new Set(faces).size).toBe(12);
    expect(faces[0]).toBe(autoAvatar('bot_a'));
    expect(faces.some((f) => LOB_JOBS.some((j) => j.id === f))).toBe(false);
  });

  it('shows a template agent its job as Automatic, and keeps a stamped job when the role changed', () => {
    const auto = pick({ role: botTemplate('help-desk')!.role });
    expect([...auto.matchAll(/data-face="([a-z]+)"/g)][0]![1]).toBe('headset');
    const kept = pick({ value: 'stock:headset', role: 'something else now' });
    expect(kept).toMatch(/aria-checked="true" aria-label="Headset"/);
  });

  it('offers an outside agent only its letters or an image of its own', () => {
    const store = new Store();
    const transport = new FixtureTransport();
    store.set({ bots: [bot({ name: 'Codex', modelPolicy: { primary: 'acp:codex', light: 'x' } })] });
    const html = renderToStaticMarkup(
      <RuntimeProvider runtime={{ store, actions: new Actions(store, transport), transport }}>
        <AvatarPicker botId="bot_a" name="Codex" outside value={null} onChange={() => undefined} />
      </RuntimeProvider>,
    );
    expect(html).not.toContain('/avatars/');
    expect(html).toContain('sigil--outside');
    expect(html).toContain('Upload');
  });
});

describe('Lob’s face moves with its agent', () => {
  const sigil = css('./sigil.css');
  const tokens = css('../styles/tokens.css');
  const rule = (sel: string): string => {
    const i = sigil.indexOf(sel);
    expect(i, sel).toBeGreaterThan(-1);
    return sigil.slice(i, sigil.indexOf('}', i));
  };

  it('breathes while working, nudges while waiting, settles once when done, from data-lob', () => {
    expect(rule(".sigil[data-lob='working'] .lob-img")).toMatch(/animation: lob-breathe var\(--loop-lob-breathe\) [^;]* infinite/);
    expect(rule(".sigil[data-lob='waiting'] .lob-img")).toMatch(/animation: lob-nudge var\(--loop-lob-nudge\) [^;]* infinite/);
    // Once, not a loop.
    const done = rule(".sigil[data-lob='done'] .lob-img");
    expect(done).toContain('animation: lob-done var(--dur-lob-done)');
    expect(done).not.toContain('infinite');
    // Idle and stuck are still: no rule moves them.
    expect(sigil).not.toMatch(/data-lob='(stuck|idle)'\][^{]*\{[^}]*animation/);
  });

  it('moves only the picture, by transform alone, so nothing is laid out or painted again', () => {
    const frames = [...sigil.matchAll(/@keyframes (lob-[\w-]+)\s*\{([\s\S]*?)\n\}/g)];
    expect(frames.map((m) => m[1]).sort()).toEqual(['lob-breathe', 'lob-done', 'lob-nudge']);
    for (const [, name, body] of frames) {
      const props = new Set([...body!.matchAll(/([a-z-]+)\s*:/g)].map((m) => m[1]));
      for (const p of props) expect(['scale', 'translate', 'rotate', 'opacity'], `${name}: ${p}`).toContain(p);
    }
    // The breath is 4% at most.
    expect(sigil).toMatch(/scale: 1\.04;/);
  });

  it('is still for someone who asked for less motion', () => {
    const i = sigil.lastIndexOf('@media (prefers-reduced-motion: reduce)', sigil.indexOf('@keyframes lob-done') + 400);
    expect(sigil.slice(i, sigil.indexOf('}', sigil.indexOf('{', i) + 1) + 1)).toMatch(/\.sigil\[data-lob\] \.lob-img,\s*\.mascot\[data-lob\] \.lob-img \{\s*animation: none;/);
  });

  it('takes its pace from tokens, and the settle matches the component', () => {
    expect(tokens).toMatch(/--loop-lob-breathe: 2\.4s;/);
    expect(tokens).toMatch(/--loop-lob-nudge: \d+(\.\d+)?s;/);
    expect(tokens).toContain(`--dur-lob-done: ${DONE_MS}ms;`);
  });

  it('settles only when work it was doing ends', () => {
    expect(settles('working', null)).toBe(true);
    expect(settles('waiting', null)).toBe(true);
    // A face that was at rest, or stuck, has nothing to settle from.
    expect(settles(null, null)).toBe(false);
    expect(settles('stuck', null)).toBe(false);
    // Still going, or now stuck: not done.
    expect(settles('working', 'waiting')).toBe(false);
    expect(settles('working', 'stuck')).toBe(false);
  });

  it('a face rendered at rest carries no state to move by', () => {
    const html = renderToStaticMarkup(<BotSigil id="bot_a" name="Ada" size={20} />);
    expect(html).not.toContain('data-lob');
    expect(renderToStaticMarkup(<BotSigil id="bot_a" name="Ada" size={20} state="working" />)).toContain('data-lob="working"');
  });
});
