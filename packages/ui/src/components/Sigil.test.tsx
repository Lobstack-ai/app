import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { LOB_JOBS, LOB_TIPS, autoAvatar, botTemplate, type Bot } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { LOOKS } from './agentLook.js';
import { BotSigil, initials, monogram } from './Sigil.js';
import { AvatarPicker } from './AvatarPicker.js';

const here = (f: string): string => fileURLToPath(new URL(f, import.meta.url));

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
const PNG = 'data:image/png;base64,iVBORw0KGgo=';

describe('an agent’s picture', () => {
  it('is a line drawing on a disc for every id an agent can store, and no robot is left', () => {
    for (const { id } of [...LOB_TIPS, ...LOB_JOBS]) {
      const html = face(bot({ avatar: `stock:${id}` }));
      expect(faceOf(html), id).toBe(id);
      expect(html, id).toContain(LOOKS[id].path);
      expect(html, id).not.toContain('<img');
    }
    expect(existsSync(here('../../public/avatars'))).toBe(false);
  });

  it('gives the twelve to choose from twelve different drawings', () => {
    expect(new Set(LOB_TIPS.map((t) => LOOKS[t.id].path)).size).toBe(LOB_TIPS.length);
    expect(new Set(LOB_TIPS.map((t) => LOOKS[t.id].name)).size).toBe(LOB_TIPS.length);
  });

  it('is the same one everywhere for the same agent, and survives a rename', () => {
    expect(faceOf(face(bot()))).toBe(autoAvatar('bot_a'));
    expect(faceOf(face(bot({ name: 'Grace' }), { size: 40 }))).toBe(autoAvatar('bot_a'));
  });

  it('keeps an old choice, and fits the job when a template made it', () => {
    expect(faceOf(face(bot({ avatar: 'stock:fox' })))).toBe('ring');
    expect(faceOf(face(bot({ role: botTemplate('ledger')!.role })))).toBe('eyeshade');
  });

  it('keeps an outside agent’s maker’s mark, or its initials', () => {
    const claude = face(bot({ name: 'Claude Code', modelPolicy: { primary: 'acp:claude-code', light: 'acp:claude-code' } }));
    expect(claude).toContain('sigil--brand');
    expect(claude).toContain('#D97757');
    const other = face(bot({ name: 'Repo Watcher', modelPolicy: { primary: 'acp:unknown', light: 'acp:unknown' } }));
    expect(other).toContain('>RW<');
  });

  it('shows an uploaded picture', () => {
    expect(face(bot({ avatar: PNG }))).toContain(`src="${PNG}"`);
  });

  it('says what the agent is doing with a dot and in words, and shows no dot unless asked', () => {
    expect(face(bot())).not.toContain('sigil__dot');
    for (const [state, words] of [['working', 'working'], ['waiting', 'waiting on you'], ['stuck', 'stuck']] as const) {
      const html = renderToStaticMarkup(<BotSigil id="bot_a" name="Ada" state={state} />);
      expect(html).toContain(`sigil__dot--${state}`);
      expect(html).toContain(`aria-label="Ada, ${words}"`);
    }
    expect(renderToStaticMarkup(<BotSigil id="bot_a" name="Ada" state="idle" />)).toContain('aria-label="Ada"');
  });

  it('is a plain disc with a plus before there is an agent', () => {
    expect(faceOf(renderToStaticMarkup(<BotSigil />))).toBe('none');
  });

  it('knows a name’s letters', () => {
    expect(monogram('ada')).toBe('A');
    expect(initials('Repo Watcher')).toBe('RW');
    expect(initials('Ledger')).toBe('Le');
  });

  it('takes its dot’s colors from tokens', () => {
    expect(readFileSync(here('./sigil.css'), 'utf8')).not.toMatch(/#[0-9a-f]{3,8}\b/i);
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
    expect(html).toContain('data-face="outside"');
    expect(html).toContain('Upload');
  });
});

