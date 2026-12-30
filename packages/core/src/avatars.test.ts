import { describe, expect, it } from 'vitest';
import {
  LEGACY_AVATARS,
  LOB_JOBS,
  LOB_TIPS,
  MAX_AVATAR_CHARS,
  STOCK_AVATARS,
  autoAvatar,
  avatarProblem,
  botFace,
  jobForTemplate,
  readAvatar,
  templateAvatar,
} from './avatars.js';
import { botTemplate } from './templates.js';

const b64 = (bytes: number[]): string => btoa(String.fromCharCode(...bytes));
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13];
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1];
const WEBP = [...'RIFF'].map((c) => c.charCodeAt(0)).concat([0, 0, 0, 0], [...'WEBPVP8 '].map((c) => c.charCodeAt(0)));
const SVG = [...'<svg xmlns="http://www.w3.org/2000/svg">'].map((c) => c.charCodeAt(0));

const FIRST = ['robot', 'bolt', 'cat', 'fox', 'owl', 'bear', 'rabbit', 'penguin', 'octopus', 'frog', 'bird', 'whale',
  'dog', 'panda', 'lion', 'alien', 'ghost', 'astronaut', 'mushroom', 'cactus', 'rocket', 'planet', 'bulb', 'spark'];
const CREATURES = ['lob', 'antenna', 'visor', 'bun', 'tufts', 'crest', 'sprout', 'drop', 'gear', 'wisp', 'orbit',
  'horns', 'beanie', 'jelly', 'spark', 'hop'];
const SHAPES = ['round', 'squircle', 'tall', 'wide', 'egg', 'dome', 'hex', 'cloud', 'shield', 'peak', 'screen', 'octo'];

describe('avatars', () => {
  it('is one head with twelve antenna tips, in the locked order, and six jobs', () => {
    expect(LOB_TIPS.map((t) => `${t.id}/${t.colour}`)).toEqual([
      'sphere/teal', 'star/periwinkle', 'ring/orange', 'bolt/violet', 'leaf/lime', 'diamond/cyan',
      'heart/pink', 'spark/coral', 'cube/indigo', 'moon/lavender', 'cone/aqua', 'flower/rose',
    ]);
    expect(STOCK_AVATARS).toBe(LOB_TIPS);
    const ids = [...LOB_TIPS, ...LOB_JOBS].map((a) => a.id);
    expect(new Set(ids).size).toBe(18);
  });

  it('gives each job face to a template that exists', () => {
    for (const j of LOB_JOBS) {
      expect(botTemplate(j.template), j.template).toBeTruthy();
      expect(jobForTemplate(j.template)).toBe(j.id);
    }
    expect(jobForTemplate('help-desk')).toBe('headset');
    expect(jobForTemplate('counsel')).toBe('glasses');
    expect(jobForTemplate('content')).toBe('pencil');
    expect(jobForTemplate('ops')).toBe('hardhat');
    expect(jobForTemplate('ledger')).toBe('eyeshade');
    expect(jobForTemplate('pipeline')).toBe('bowtie');
    expect(jobForTemplate('research')).toBeNull();
    expect(templateAvatar('help-desk')).toBe('stock:headset');
    expect(templateAvatar('research')).toBe('stock:bolt');
    expect(templateAvatar('nothing-like-it')).toBeNull();
  });

  it('accepts null, a colour, and real PNG, JPEG and WebP bytes', () => {
    expect(avatarProblem(null)).toBeNull();
    expect(avatarProblem('stock:sphere')).toBeNull();
    expect(avatarProblem('stock:headset')).toBeNull();
    // The colours of the set before are still valid.
    expect(avatarProblem('stock:teal')).toBeNull();
    // Values saved by earlier sets are still valid.
    expect(avatarProblem('stock:fox')).toBeNull();
    expect(avatarProblem('stock:round-7')).toBeNull();
    expect(avatarProblem(`data:image/png;base64,${b64(PNG)}`)).toBeNull();
    expect(avatarProblem(`data:image/jpeg;base64,${b64(JPEG)}`)).toBeNull();
    expect(avatarProblem(`data:image/webp;base64,${b64(WEBP)}`)).toBeNull();
  });

  /* An <img src> is rendered by the same engine as the app. SVG is a document. */
  it('refuses SVG, including SVG wearing a PNG label', () => {
    expect(avatarProblem(`data:image/svg+xml;base64,${b64(SVG)}`)).toBeTruthy();
    expect(avatarProblem(`data:image/png;base64,${b64(SVG)}`)).toBeTruthy();
  });

  it('refuses unknown keys, other schemes, and anything too large', () => {
    expect(avatarProblem('stock:mickey')).toBeTruthy();
    expect(avatarProblem('stock:round-0')).toBeTruthy();
    expect(avatarProblem('stock:round-12')).toBeTruthy();
    expect(avatarProblem('stock:teal-3')).toBeTruthy();
    expect(avatarProblem('https://example.com/a.png')).toBeTruthy();
    expect(avatarProblem('javascript:alert(1)')).toBeTruthy();
    expect(avatarProblem(`data:image/png;base64,${b64(PNG)}${'A'.repeat(MAX_AVATAR_CHARS)}`)).toBeTruthy();
  });

  it('reads a stored value into what to draw', () => {
    expect(readAvatar(null)).toEqual({ kind: 'none' });
    expect(readAvatar('stock:moon')).toEqual({ kind: 'stock', id: 'moon' });
    expect(readAvatar('stock:eyeshade')).toEqual({ kind: 'stock', id: 'eyeshade' });
    expect(readAvatar('stock:violet')).toEqual({ kind: 'stock', id: 'bolt' });
    expect(readAvatar('AB')).toEqual({ kind: 'invalid' });
    expect(readAvatar(`data:image/png;base64,${b64(PNG)}`).kind).toBe('image');
  });

  it('maps every key of every earlier set, colours included, to a tip', () => {
    const colours = new Set<string>(LOB_TIPS.map((a) => a.id));
    const OLD_COLOURS = ['blue', 'teal', 'violet', 'apricot', 'sky', 'magenta', 'indigo', 'mint', 'purple', 'pink', 'slate'];
    const keys = [...FIRST, ...CREATURES, ...SHAPES, ...OLD_COLOURS];
    for (const shape of SHAPES) for (let n = 1; n <= 11; n += 1) keys.push(`${shape}-${n}`);
    for (const key of keys) {
      const read = readAvatar(`stock:${key}`);
      expect(read.kind, key).toBe('stock');
      expect(colours.has(read.kind === 'stock' ? read.id : ''), key).toBe(true);
    }
    // bolt and spark are tips now; every other key is in the legacy table.
    expect(Object.keys(LEGACY_AVATARS).sort()).toEqual(
      [...new Set([...FIRST, ...CREATURES, ...SHAPES])].filter((k) => k !== 'bolt' && k !== 'spark').sort(),
    );
    // A person's earlier pick keeps its nearest hue.
    expect(readAvatar('stock:blue')).toEqual({ kind: 'stock', id: 'star' });
    expect(readAvatar('stock:teal')).toEqual({ kind: 'stock', id: 'sphere' });
    expect(readAvatar('stock:apricot')).toEqual({ kind: 'stock', id: 'ring' });
    expect(readAvatar('stock:robot')).toEqual({ kind: 'stock', id: 'moon' });
    expect(readAvatar('stock:egg-1')).toEqual({ kind: 'stock', id: 'sphere' });
    expect(readAvatar('stock:bolt')).toEqual({ kind: 'stock', id: 'bolt' });
    // Not a key: an object's own property names are not faces.
    expect(readAvatar('stock:toString')).toEqual({ kind: 'invalid' });
  });
});

describe('autoAvatar', () => {
  it('gives an id the same tip every time', () => {
    for (let i = 0; i < 50; i += 1) expect(autoAvatar(`bot_${i}`)).toBe(autoAvatar(`bot_${i}`));
  });

  /*
   * Pinned, not just "stable": these are faces people will know their agents
   * by. If this fails, the hash or LOB_TIPS' order changed, and every agent
   * that never chose a picture just changed face.
   */
  it('is pinned for known ids', () => {
    expect({
      bot_triage: autoAvatar('bot_triage'),
      bot_repo: autoAvatar('bot_repo'),
      bot_ledger: autoAvatar('bot_ledger'),
      bot_1: autoAvatar('bot_1'),
    }).toMatchInlineSnapshot(`
      {
        "bot_1": "sphere",
        "bot_ledger": "flower",
        "bot_repo": "spark",
        "bot_triage": "leaf",
      }
    `);
  });

  it('spreads sequential ids across all twelve tips', () => {
    const seen = new Set<string>();
    for (let i = 1; i <= 80; i += 1) seen.add(autoAvatar(`bot_${i}`));
    expect(seen.size).toBe(LOB_TIPS.length);
  });
});

describe('botFace', () => {
  const helpDesk = botTemplate('help-desk')!;

  it('comes from the id, so a rename leaves it alone', () => {
    const before = botFace({ id: 'bot_x', name: 'Ada', role: 'writes things' });
    const after = botFace({ id: 'bot_x', name: 'Grace', role: 'writes things' });
    expect(before).toEqual({ kind: 'lob', id: autoAvatar('bot_x') });
    expect(after).toEqual(before);
  });

  it('falls back to the name only when there is no id, and to nothing with neither', () => {
    expect(botFace({ name: 'Ada' })).toEqual(botFace({ name: ' Ada ' }));
    expect(botFace({ name: 'Ada' }).kind).toBe('lob');
    expect(botFace({})).toEqual({ kind: 'none' });
  });

  it('keeps what the person picked, old colours mapped onto the tips', () => {
    expect(botFace({ id: 'bot_x', avatar: 'stock:heart' })).toEqual({ kind: 'lob', id: 'heart' });
    expect(botFace({ id: 'bot_x', avatar: 'stock:pink' })).toEqual({ kind: 'lob', id: 'heart' });
    expect(botFace({ id: 'bot_x', avatar: 'stock:nonsense' })).toEqual({ kind: 'lob', id: autoAvatar('bot_x') });
  });

  it('dresses an agent made from a job template, by its stamp or by its unchanged role', () => {
    expect(botFace({ id: 'bot_x', avatar: 'stock:headset', role: 'anything at all' })).toEqual({ kind: 'lob', id: 'headset' });
    expect(botFace({ id: 'bot_x', role: helpDesk.role })).toEqual({ kind: 'lob', id: 'headset' });
    expect(botFace({ id: 'bot_x', role: `  ${helpDesk.role.toUpperCase()} ` })).toEqual({ kind: 'lob', id: 'headset' });
    // A template without a job, a near-miss role, and the name alone do not.
    expect(botFace({ id: 'bot_x', role: botTemplate('research')!.role })).toEqual({ kind: 'lob', id: autoAvatar('bot_x') });
    expect(botFace({ id: 'bot_x', name: 'Help Desk', role: 'answers support email' })).toEqual({ kind: 'lob', id: autoAvatar('bot_x') });
    // A picked tip wins over the job.
    expect(botFace({ id: 'bot_x', avatar: 'stock:moon', role: helpDesk.role })).toEqual({ kind: 'lob', id: 'moon' });
  });

  it('never puts Lob on an outside agent', () => {
    for (const model of ['acp:claude-code', 'acp:codex', 'acp:hermes', 'acp:something-new']) {
      expect(botFace({ id: 'bot_x', model })).toEqual({ kind: 'outside' });
      expect(botFace({ id: 'bot_x', model, avatar: 'stock:star', role: helpDesk.role })).toEqual({ kind: 'outside' });
    }
    expect(botFace({ id: 'bot_x', model: 'claude-sonnet-5' }).kind).toBe('lob');
    // Their own uploaded picture is still theirs.
    expect(botFace({ id: 'bot_x', model: 'acp:codex', avatar: `data:image/png;base64,${b64(PNG)}` }).kind).toBe('image');
  });
});
