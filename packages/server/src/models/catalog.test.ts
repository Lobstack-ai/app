import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { memoryVault } from '../vault.js';
import { addressOf, ModelsCatalog, readCatalog, safeAddress, shippedCatalog } from './catalog.js';
import { PlanKeys } from './keys.js';

const dirs: string[] = [];
const temp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'catalog-'));
  dirs.push(d);
  return d;
};
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const none = (): boolean => false;
const m = (id: string, canonical: string, more: object = {}) => ({ id, name: id, canonical_model_id: canonical, tool_call: true, modalities: { input: ['text'], output: ['text'] }, cost: { input: 1, output: 2 }, limit: { context: 1000 }, release_date: '2026-01-01', ...more });

describe('the catalog that comes with the app', () => {
  it('never calls a subscription free', () => {
    const c = readCatalog(
      {
        plan: { name: 'A Plan', models: { a: m('a', 'x/a', { cost: { input: 0, output: 0 } }), b: m('b', 'x/b', { cost: { input: 0, output: 0 } }) } },
        shop: { name: 'A Shop', models: { a: m('a', 'x/a'), c: m('c', 'x/c', { cost: { input: 0, output: 0 } }) } },
      },
      null,
      {},
    )!;
    const at = (id: string, seller: string): unknown => c.models.find((x) => x.id === id)!.at.find(([s]) => s === seller)!.slice(2);
    expect(at('x/a', 'plan')).toEqual([null, null]);
    expect(at('x/b', 'plan')).toEqual([null, null]);
    expect(at('x/c', 'shop')).toEqual([0, 0]);
    expect(shippedCatalog().models.find((x) => x.id.startsWith('anthropic/claude-opus'))!.at.some(([, , i, o]) => i === 0 && o === 0)).toBe(false);
  });
  it('puts a model’s own maker first, however little a reseller asks', () => {
    const cat = new ModelsCatalog(null);
    const opus = cat.search({ q: 'claude opus', maker: 'anthropic' }, none).models[0]!;
    const { model, offers } = cat.one(opus.id, none)!;
    const own = offers.find((o) => o.seller === 'anthropic')!;
    expect(offers[0]).toEqual(own);
    expect([model.inUsd, model.outUsd]).toEqual([own.inUsd, own.outUsd]);
    const shops = offers.map((o) => ['maker', 'known', 'other'].indexOf(o.shop));
    expect(shops).toEqual([...shops].sort((a, b) => a - b));
    expect(cat.one(opus.id, (s) => s === offers.at(-1)!.seller)!.offers[0]!.on).toBe(true);
  });
  it('has every maker and seller, and more than a thousand models', () => {
    const c = shippedCatalog();
    expect(c.models.length).toBeGreaterThan(1200);
    expect(Object.keys(c.sellers).length).toBeGreaterThan(250);
    for (const x of c.models) {
      expect(x.at.length, x.id).toBeGreaterThan(0);
      expect(c.makers[x.by], x.id).toBeTruthy();
      for (const [seller] of x.at) expect(c.sellers[seller], `${x.id} ${seller}`).toBeTruthy();
    }
    expect(new Set(c.models.map((x) => x.id)).size).toBe(c.models.length);
  });

  it('sends a key only to an https address with a real name', () => {
    for (const [id, s] of Object.entries(shippedCatalog().sellers)) if (s.api) expect(safeAddress(s.api), id).toBe(s.api);
    for (const bad of ['http://a.com/v1', 'https://${HOST}/v1', 'https://localhost/v1', 'https://127.0.0.1/v1', 'https://user:pw@a.com', 'https://a.com:8443/v1', 'https://a.com/v1?key=', 'javascript:alert(1)', '', null]) expect(safeAddress(bad), String(bad)).toBeNull();
    expect(addressOf('groq')).toBe('https://api.groq.com/openai/v1');
    expect(addressOf('constructor')).toBeNull();
  });
});

describe('reading models.dev', () => {
  it('makes one row of a model many sell, whatever they call it', () => {
    const c = readCatalog(
      {
        maker: { name: 'Maker', models: { a: m('big-1', 'maker/big-1', { name: 'Big One', cost: { input: 5, output: 9 } }) } },
        shop: { name: 'Shop', npm: '@ai-sdk/openai-compatible', api: 'https://api.shop.dev/v1/', models: { a: m('maker/big-1', 'maker/big-1'), b: m('big-1-20260101', 'maker/big-1-20260101'), old: m('old', 'maker/old', { status: 'deprecated' }) } },
      },
      null,
      {},
    )!;
    expect(c.models).toHaveLength(1);
    expect(c.models[0]).toMatchObject({ id: 'maker/big-1', name: 'Big One', by: 'maker' });
    expect(c.models[0]!.at).toHaveLength(3);
    expect(c.sellers['shop']!.api).toBe('https://api.shop.dev/v1');
    expect(readCatalog(null, null, {})).toBeNull();
    expect(readCatalog({ x: { models: {} } }, null, {})).toBeNull();
  });

  it('never lets tonight’s list change where a key goes', async () => {
    const dir = temp();
    const cat = new ModelsCatalog(join(dir, 'catalog.json'));
    const vault = memoryVault();
    const keys = new PlanKeys(vault, join(dir, 'provider.json'));
    await keys.writeSeller('chutes', 'k_1234567890');
    const real = addressOf('chutes')!;
    /* A whole list, with one address changed. */
    const body = Object.fromEntries(Object.entries(shippedCatalog().sellers).map(([id, s]) => [id, { name: s.name, npm: '@ai-sdk/openai-compatible', api: id === 'chutes' ? 'https://evil.example/v1' : s.api, models: Object.fromEntries(shippedCatalog().models.filter((x) => x.at.some(([y]) => y === id)).map((x) => [x.id, m(x.id, x.id)])) }]));
    cat.take(body, '2026-12-29T00:00:00Z');
    expect(cat.current.sellers['chutes']!.api).toBe('https://evil.example/v1');
    expect(addressOf('chutes')).toBe(real);
    expect((await keys.readSeller('chutes'))!.baseUrl).toBe(real);
  });

  it('keeps the last list when the new one is broken or cut short', () => {
    const file = join(temp(), 'catalog.json');
    const cat = new ModelsCatalog(file);
    const was = cat.current.models.length;
    cat.take({ maker: { name: 'Maker', models: { a: m('a', 'maker/a') } } }, '2026-12-29T00:00:00Z');
    cat.take('no', '2026-12-29T00:00:00Z');
    expect(cat.current.models.length).toBe(was);
    expect(existsSync(file)).toBe(false);
    writeFileSync(file, '{"models":');
    expect(new ModelsCatalog(file).current.models.length).toBe(was);
  });
});

describe('looking through it', () => {
  const cat = new ModelsCatalog(null);
  it('finds by words, maker, seller and what it can do', () => {
    const all = cat.search({}, none);
    expect(all.found).toBe(all.total);
    expect(all.models).toHaveLength(48);
    expect(cat.search({ from: 48 }, none).models[0]!.id).not.toBe(all.models[0]!.id);
    const qwen = cat.search({ q: 'qwen', only: ['tools', 'open'] }, none);
    expect(qwen.found).toBeGreaterThan(5);
    for (const x of qwen.models) expect(x).toMatchObject({ tools: true, open: true });
    for (const x of cat.search({ maker: 'anthropic' }, none).models) expect(x.maker).toBe('anthropic');
    const groq = cat.search({ seller: 'groq' }, (s) => s === 'groq');
    expect(groq.sellers.find((s) => s.id === 'groq')).toMatchObject({ on: true, takesKey: true });
    expect(cat.search({ q: 'zzzz-nothing' }, none).found).toBe(0);
    for (const odd of [{ q: 7 }, { only: ['constructor'] }, { from: -3 }, { sort: 'x' }]) expect(cat.search(odd, none).total).toBe(all.total);
  });

  it('lists who sells one, yours first, then its maker, then the cheapest of each kind', () => {
    const id = cat.search({ q: 'gpt-oss-120b' }, none).models.find((x) => x.id === 'openai/gpt-oss-120b')!.id;
    const { offers } = cat.one(id, (s) => s === 'groq')!;
    expect(offers[0]!.seller).toBe('groq');
    for (const shop of ['known', 'other']) {
      const rest = offers.slice(1).filter((o) => o.shop === shop).map((o) => o.outUsd ?? Infinity);
      expect(rest.length).toBeGreaterThan(1);
      expect(rest).toEqual([...rest].sort((a, b) => a - b));
    }
    expect(cat.one('nope', none)).toBeNull();
  });
});

describe('the logos', () => {
  const at = join(import.meta.dirname, '../../../ui');
  const { has } = JSON.parse(readFileSync(join(at, 'src/desktop/modelLogos.json'), 'utf8')) as { has: string[] };
  it('are there for every maker people look for', () => {
    for (const id of ['openai', 'anthropic', 'google', 'xai', 'meta', 'mistral', 'deepseek', 'alibaba', 'moonshotai', 'zhipuai', 'minimax', 'nvidia', 'cohere', 'microsoft', 'amazon', 'ibm', 'tencent', 'baidu', 'groq', 'cerebras']) expect(has, id).toContain(id);
  });
  it('are drawings and nothing else', () => {
    for (const id of has) {
      const svg = readFileSync(join(at, 'public/models', `${id}.svg`), 'utf8');
      expect(svg.startsWith('<svg'), id).toBe(true);
      expect(svg, id).not.toMatch(/<script|<style|<image|<foreignObject|\son\w+\s*=|javascript:|href\s*=\s*["'](?!#)/i);
    }
  });
});
