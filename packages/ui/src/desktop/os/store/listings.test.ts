import { describe, expect, it } from 'vitest';
import type { ConnectorCatalogEntry, LocalDetectView, PaidService } from '@harness/core';
import { skillLibrary } from '@harness/core';
import { appTouch, find, fits, listings, locked, PACKS, PROGRAMS, serviceListing, withPack, type World } from './listings.js';

const detect = (models: string[], ramMb = 65536): LocalDetectView => ({ hardware: { platform: 'linux', arch: 'x64', ramMb, gpus: [], vulkan: true, rocm: false, backend: 'vulkan', alternatives: [], reason: '' }, ollama: { running: true, url: '', version: '1', models } });
const world = (over: Partial<World> = {}): World => ({ catalog: [], connectors: [], library: [], skills: [], updates: [], made: new Set(), coders: new Set(), detect: null, services: [], approved: [], walls: [{ id: 'sea', name: 'Drift, Sea', set: 'Drift', line: 'Silk ribbons' }], programs: new Set(), ...over });
const entry = (over: Partial<ConnectorCatalogEntry>): ConnectorCatalogEntry => ({ kind: 'x', label: 'X', blurb: 'Reads X.', transport: 'http', fields: [], sampleTools: [], category: 'productivity', auth: 'signin', status: 'available', examples: [], ...over }) as unknown as ConnectorCatalogEntry;
const pack = (name: string) => PACKS.find((p) => p.name === name)!;

describe('what the Store lists', () => {
  it('has one listing for each thing', () => {
    const ids = listings(world({ detect: detect(['gemma4:12b', 'mine:latest']) })).map((l) => l.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
  it('marks what is really here, and lists a model it has never heard of', () => {
    const all = listings(world({ detect: detect(['gemma4:12b', 'mine:latest']) }));
    expect(all.find((l) => l.id === 'model:gemma4:12b')!.have).toBe(true);
    expect(all.find((l) => l.id === 'model:mine:latest')).toMatchObject({ name: 'mine', have: true });
    expect(all.find((l) => l.id === 'model:gpt-oss:120b')!.have).toBe(false);
  });
  it('puts what is written in Astac where people look for it', () => {
    const all = listings(world({ programs: new Set(['FrontDesk']) }));
    const p = all.filter((l) => l.program);
    expect(p).toHaveLength(PROGRAMS.length);
    for (const l of p) {
      expect(l.shelf, l.id).toBe(l.program!.library ? 'lob' : 'agents');
      expect(l.touch.some(([k]) => k === 'no'), l.id).toBe(true);
    }
    /* An agent sits under a chip that was there already, and no name is taken twice. */
    const jobs = new Set(all.filter((l) => l.template).map((l) => l.sub));
    for (const l of p.filter((x) => x.shelf === 'agents')) expect(jobs.has(l.sub), l.id).toBe(true);
    const names = all.filter((l) => l.shelf === 'agents').map((l) => l.name);
    expect(new Set(names).size).toBe(names.length);
    expect(p.find((l) => l.id === 'astac:front-desk')!.have).toBe(true);
    expect(p.find((l) => l.id === 'astac:smith')!.have).toBe(false);
  });
  it('finds what is for robots on every shelf', () => {
    const shelves = new Set(find(listings(world({ library: skillLibrary([]) })), 'robotics').map((l) => l.shelf));
    expect([...shelves]).toEqual(expect.arrayContaining(['agents', 'lob', 'skills']));
  });
  it('finds by any word, best name first', () => {
    const all = listings(world());
    expect(find(all, 'gemma')[0]!.name).toMatch(/^Gemma/);
    expect(find(all, 'google spaceship').length).toBe(0);
    expect(find(all, '  ')).toEqual([]);
  });
  it('says plainly what an app can’t do', () => {
    expect(appTouch(entry({ risk: 'reads' })).some(([k, t]) => k === 'no' && /change/i.test(t))).toBe(true);
    expect(appTouch(entry({ risk: 'money', scopes: ['read', 'offline_access'] })).some(([k]) => k === 'ask')).toBe(false);
    expect(appTouch(entry({ risk: 'money' }))).toContainEqual(['ask', 'Charge, refund or move money']);
  });
  it('never invents what a model weighs', () => {
    expect(fits(null, detect([]))).toBeNull();
    expect(fits(20e9, detect([]))).toMatchObject({ ok: true, tight: false, needGb: 24, haveGb: 64 });
    expect(fits(63e9, detect([]))!.words).toBe('Too big');
  });
  it('shows a service’s own price, and whether agents here can pay it', () => {
    const s: PaidService = { url: 'https://api.weather.example/v1/data/city-weather', host: 'api.weather.example', description: 'Weather for any day. And more.', prices: ['0.001 USDC on Base'], usd: 0.001, payable: false };
    expect(serviceListing(s, [])).toMatchObject({ name: 'City Weather', line: 'Weather for any day', kind: '$0.001 a call', have: false, cannot: expect.stringContaining('real money') });
  });
});

describe('adding a package to a project', () => {
  it('adds one line, and never twice', () => {
    expect(withPack(null, pack('requests'))).toBe('requests==2.34.2\n');
    expect(withPack('flask==3', pack('requests'))).toBe('flask==3\nrequests==2.34.2\n');
    expect(withPack('Requests>=2\n', pack('requests'))).toBeNull();
    expect(withPack('requests-oauth==1\n', pack('requests'))).toContain('requests==2.34.2');
  });
  it('keeps package.json as it was, but for the one line', () => {
    const was = '{\n    "name": "a",\n    "dependencies": {\n        "b": "1"\n    }\n}\n';
    expect(withPack(was, pack('zod'))).toBe('{\n    "name": "a",\n    "dependencies": {\n        "b": "1",\n        "zod": "4.6.7"\n    }\n}\n');
    expect(() => withPack('{ not json', pack('zod'))).toThrow();
    expect(withPack('{"devDependencies":{"vite":"1"}}', pack('vite'))).toBeNull();
  });
  it('goes under [dependencies] in Cargo.toml', () => {
    expect(withPack('[package]\nname = "a"\n\n[dependencies]\nserde = "1"\n', pack('tokio'))).toBe('[package]\nname = "a"\n\n[dependencies]\ntokio = "1.55.0"\nserde = "1"\n');
    expect(withPack('[package]\n', pack('tokio'))).toBe('[package]\n\n[dependencies]\ntokio = "1.55.0"\n');
  });
  it('uses Go’s full name', () => {
    expect(withPack('module a\n', pack('gin'))).toBe('module a\n\nrequire github.com/gin-gonic/gin v1.12.0\n');
  });
});

describe('what an app’s page says', () => {
  const files = { kind: 'filesystem', auth: 'local' } as const;
  it('asks for a key only where there is one', () => {
    expect(locked(entry(files))).toBe(false);
    expect(locked(entry({ auth: 'token' }))).toBe(true);
    expect(locked(entry({ ...files, fields: [{ key: 'k', label: 'Key', secret: true, required: true }] }))).toBe(true);
    expect(appTouch(entry(files)).map((t) => t[1])).not.toContain('See your password or key');
  });
});
