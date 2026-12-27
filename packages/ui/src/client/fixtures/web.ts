import type { AgentDownload, SavedLogin, WebApp, WebAsk, WebDownload, WebField, WebFrame, WebMark, WebState, WebTab, WebView, WebVisit } from '@harness/core';
import { readAddress } from '@harness/core';

/**
 * The person's browser for the demo (`?fixtures=1`): the design's own made-up
 * sites, drawn here, behaving like the real service (server webBrowser.ts) as
 * far as a drawing can: tabs, addresses, bookmarks, history and downloads.
 */

interface Row {
  a: string;
  b: string;
}
interface Site {
  title: string;
  small: string;
  head: string;
  note: string;
  rows: Row[];
  total?: Row;
}
const SITES: Record<string, Site> = {
  'oaklinefencing.example/quote/2291': {
    title: 'Oakline Fencing · Quote 2291',
    small: 'Oakline Fencing · Quote 2291',
    head: 'Your fence, ready to build',
    note: 'Valid until January 15 · Start as soon as January 9',
    rows: [
      { a: 'Cedar privacy fence, 120 ft', b: '$4,200.00' },
      { a: 'Gate kit, 4 ft', b: '$420.00' },
      { a: 'Remove the old fence', b: '$240.00' },
    ],
    total: { a: 'Total', b: '$4,860.00' },
  },
  'cedartable.example/menus/winter': {
    title: 'Cedar Table Catering',
    small: 'Cedar Table Catering',
    head: 'Winter menu for groups',
    note: 'Delivered anywhere in Chicago · from 12 people',
    rows: [
      { a: 'Roasted squash soup', b: '$6 a head' },
      { a: 'Herb chicken or mushroom risotto', b: '$22 a head' },
      { a: 'Winter greens, pears, walnuts', b: '$5 a head' },
      { a: 'Brown butter cake', b: '$5 a head' },
    ],
    total: { a: 'For 24 people', b: '$912.00' },
  },
  'venuefinder.example/chicago/groups?size=24&date=jan-15': {
    title: 'Chicago venues for 24',
    small: 'VenueFinder · Chicago',
    head: 'Spaces for 24 on January 15',
    note: '3 results under $3,000',
    rows: [
      { a: 'The Foundry Loft · West Loop · 30 seated', b: '$2,400' },
      { a: 'Lakeview Commons · Lakeview · 40 seated', b: '$2,950' },
      { a: 'Ravenswood Hall · Ravenswood · 26 seated', b: '$1,800' },
    ],
  },
};
/** A log-in page: its boxes, where they are drawn, and what is in them. */
const LOG_IN = 'portal.oaklinefencing.example/log-in';
const HOME = 'portal.oaklinefencing.example/quotes/2291';
SITES[LOG_IN] = { title: 'Oakline portal · Log in', small: 'Oakline Fencing', head: 'Log in to your portal', note: '', rows: [] };
SITES[HOME] = { ...SITES['oaklinefencing.example/quote/2291']!, title: 'Oakline portal · Quote 2291', small: 'Oakline Fencing · Customer portal', head: 'Welcome back, Dana', note: 'Quote 2291 · $4,860.00 · deposit $480.00 due on signing' };
const boxes = (w: number): Record<'username' | 'password' | 'send', { x: number; y: number; w: number; h: number }> => {
  const x = (w - Math.min(760, w - 48)) / 2;
  return { username: { x, y: 134, w: 340, h: 40 }, password: { x, y: 206, w: 340, h: 40 }, send: { x, y: 264, w: 340, h: 42 } };
};
const typed = { username: '', password: '' };
let field: WebField | null = null;
/** The box the keys go to. What is offered under it goes once they type. */
let into: 'username' | 'password' | null = null;
let keep: WebState['keep'] = null;
let permits: WebState['permits'] = {};
let apps: WebApp[] = [];
let waitingFor: AgentDownload[] = [];
let asked = false;
/** What the sample searches find: the sample sites. */
const FOUND: Array<{ title: string; url: string; about: string; when: RegExp }> = [
  { url: 'https://venuefinder.example/chicago/groups?size=24&date=jan-15', title: 'Spaces for groups in Chicago · VenueFinder', about: 'Compare rooms for 12 to 200 people, with prices and open dates', when: /venue|space|room|offsite|event|chicago/i },
  { url: 'https://cedartable.example/menus/winter', title: 'Cedar Table Catering · Winter menu', about: 'Group menus delivered anywhere in Chicago, from 12 people', when: /cater|food|lunch|menu|chicago/i },
  { url: 'https://oaklinefencing.example/quote/2291', title: 'Oakline Fencing · Quotes in a day', about: 'Cedar, composite and steel fences. Most jobs start within two weeks', when: /fence|fencing|gate|oakline|contractor/i },
];
const siteAt = (url: string): Site | undefined => SITES[url.replace(/^https?:\/\//, '')];

let n = 0;
const id = (): string => `web_${(n += 1)}`;
const tabFor = (url: string): WebTab => ({ id: id(), url, title: siteAt(url)?.title ?? '', icon: null, loading: false, error: null, zoom: 1, canBack: false, canForward: false, results: null });
const ago = (minutes: number): string => new Date(Date.now() - minutes * 60_000).toISOString();

const addresses = Object.keys(SITES).map((k) => `https://${k}`);
const tabs = [tabFor(addresses[2]!), tabFor(addresses[1]!), tabFor(addresses[0]!)];
const marks: WebMark[] = [
  { id: id(), name: 'Venues', url: addresses[2]!, icon: null },
  { id: id(), name: 'Catering', url: addresses[1]!, icon: null },
  { id: id(), name: 'Oakline Quote', url: addresses[0]!, icon: null },
  { id: id(), name: 'Oakline Portal', url: `https://${LOG_IN}`, icon: null },
];
const downloads: WebDownload[] = [{ id: id(), name: 'oakline-quote-2291.pdf', from: 'oaklinefencing.example', state: 'done', got: 184_320, total: 184_320, path: 'C:\\Users\\dan\\Downloads\\oakline-quote-2291.pdf', at: ago(1_500) }];
const often = (['github.com', 'fly.io', 'stripe.com', 'notion.so', 'linear.app'] as const).map((h, i): WebVisit => ({ id: id(), url: `https://${h}/`, title: h, at: ago(2_000 + i) }));
let visits: WebVisit[] = [
  { id: id(), url: addresses[2]!, title: SITES['venuefinder.example/chicago/groups?size=24&date=jan-15']!.title, at: ago(4) },
  { id: id(), url: addresses[1]!, title: 'Cedar Table Catering', at: ago(22) },
  { id: id(), url: addresses[0]!, title: 'Oakline Fencing · Quote 2291', at: ago(1_510) },
  ...often,
];
const closed: WebTab[] = [];
let view: WebView = { width: 1176, height: 560, scale: 1 };
let frames = 0;
let ask: WebAsk | null = null;
const s: Omit<WebState, 'tabs' | 'downloads' | 'marks' | 'closed' | 'ask' | 'field' | 'keep' | 'permits'> = { rev: 1, status: 'ready', problem: null, active: tabs[0]!.id, showMarks: true, held: null, search: 'duckduckgo', profile: 'Work', stopped: 1_284, said: null };
let waiting: Array<() => void> = [];
const wake = (): void => {
  for (const f of waiting.splice(0)) f();
};
const changed = (): void => {
  s.rev += 1;
  frames += 1;
  wake();
};
const state = (): WebState => ({ ...s, tabs: tabs.map((t) => ({ ...t })), marks: [...marks], downloads: [...downloads], closed: closed.length, ask, field: field?.tabId === s.active ? field : null, keep, permits });

function draw(tab: WebTab): WebFrame | null {
  const site = siteAt(tab.url);
  if (!site || typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  const w = Math.round(view.width / tab.zoom);
  const h = Math.round(view.height / tab.zoom);
  const k = view.scale * tab.zoom;
  c.width = Math.round(w * k);
  c.height = Math.round(h * k);
  const g = c.getContext('2d');
  if (!g) return null;
  g.scale(k, k);
  const ink = '#1d1d1f';
  const quiet = '#6e6e73';
  const say = (text: string, x: number, y: number, size: number, color: string, weight = 400, right = false): void => {
    g.font = `${weight} ${size}px Geist, ui-sans-serif, system-ui, sans-serif`;
    g.fillStyle = color;
    g.textAlign = right ? 'right' : 'left';
    g.fillText(text, x, y);
  };
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, w, h);
  const wide = Math.min(760, w - 48);
  const x = (w - wide) / 2;
  say(site.small, x, 52, 12, quiet);
  say(site.head, x, 88, 26, ink, 600);
  say(site.note, x, 114, 14, quiet);
  if (tab.url.endsWith(LOG_IN)) {
    const b = boxes(w);
    for (const [k, label] of [['username', 'Email'], ['password', 'Password']] as const) {
      say(label, b[k].x, b[k].y - 10, 13, quiet);
      g.strokeStyle = into === k ? '#4c62c6' : '#c9c9ce';
      g.strokeRect(b[k].x, b[k].y, b[k].w, b[k].h);
      say(k === 'password' ? '•'.repeat(typed.password.length) : typed.username, b[k].x + 12, b[k].y + 26, 15, ink);
    }
    g.fillStyle = ink;
    g.fillRect(b.send.x, b.send.y, b.send.w, b.send.h);
    g.fillStyle = '#ffffff';
    g.fillText('Log In', b.send.x + 146, b.send.y + 26);
  }
  let y = 160;
  for (const r of [...site.rows, ...(site.total ? [site.total] : [])]) {
    const total = r === site.total;
    g.fillStyle = '#e8e8ed';
    g.fillRect(x, y + 18, wide, 1);
    say(r.a, x, y, 15, ink, total ? 600 : 400);
    say(r.b, x + wide, y, 15, ink, total ? 600 : 400, true);
    y += 46;
  }
  return { n: frames, tabId: tab.id, data: c.toDataURL('image/jpeg', 0.92).split(',')[1] ?? '', w, h };
}

const tabOf = (p: Record<string, unknown>): WebTab => tabs.find((t) => t.id === p.id) ?? tabs[0]!;
function open(tab: WebTab, asked: string): void {
  const to = readAddress(asked, s.search);
  if (to.kind === 'no') throw new Error(to.why);
  tab.url = to.url;
  tab.title = siteAt(to.url)?.title ?? '';
  tab.results = null;
  tab.canBack = true;
  field = null;
  into = null;
  if (to.kind === 'search') {
    const found = FOUND.filter((f) => f.when.test(asked)).map(({ title, url, about }) => ({ title, url, about }));
    Object.assign(tab, { title: `${asked} · Search`, error: null, results: { q: asked, state: found.length ? 'ok' : 'none', found } });
    return;
  }
  const { host } = new URL(to.url);
  if (/^northwnd\./.test(host)) return void (tab.error = { kind: 'no-site', title: 'Can’t Find This Site', text: '', code: 'ERR_NAME_NOT_RESOLVED', near: ['oaklinefencing.example', 'venuefinder.example'] });
  if (/^fly-billing\./.test(host))
    return void (tab.error = { kind: 'unsafe', title: '', text: '', code: 'ERR_CERT_COMMON_NAME_INVALID', near: ['fly.io'], facts: [['Address', host], ['First seen', 'Today'], ['Certificate', 'Made out to a different name'], ['The real one', 'fly.io']] });
  tab.error = siteAt(to.url) ? null : { kind: 'other', title: 'Only a Demo', text: 'This demo has three made-up sites, in the bookmarks. The app opens real ones', code: 'DEMO' };
  if (!tab.error) visits = [{ id: id(), url: to.url, title: tab.title, at: ago(0) }, ...visits];
}

const param = (k: string): boolean => new URLSearchParams(globalThis.location?.search ?? '').has(k);

/** A press on the sample log-in page. */
function press(tab: WebTab, x: number, y: number): void {
  if (!tab.url.endsWith(LOG_IN)) return;
  const b = boxes(Math.round(view.width / tab.zoom));
  const z = tab.zoom;
  const at = (['username', 'password', 'send'] as const).find((k) => x / z >= b[k].x && x / z <= b[k].x + b[k].w && y / z >= b[k].y && y / z <= b[k].y + b[k].h);
  if (at === 'send' && typed.password) {
    if (typed.password !== 'not-a-real-password') keep = { id: id(), site: 'portal.oaklinefencing.example', username: typed.username, changed: true };
    Object.assign(typed, { username: '', password: '' });
    open(tab, `https://${HOME}`);
    return;
  }
  const box = at === 'send' ? 'username' : at;
  into = box ?? null;
  field = box ? { tabId: tab.id, kind: box, box: { x: b[box].x * z, y: b[box].y * z, w: b[box].w * z, h: b[box].h * z } } : null;
}

export async function demoWeb(method: string, p: Record<string, unknown>, agents: readonly string[], logins: readonly SavedLogin[]): Promise<unknown> {
  const ok = { ok: true };
  const done = (): typeof ok => (changed(), ok);
  switch (method) {
    case 'web.next': {
      const fresh = (): boolean => p.rev !== s.rev || (p.pictures !== false && Number(p.frame ?? 0) < frames);
      if (!frames) frames = 1;
      if (!fresh()) await new Promise<void>((r) => (waiting.push(r), setTimeout(r, 20_000)));
      // An app's own window has its own pages: here, the one tab that is at that app.
      const host = p.in ? new URL(apps.find((a) => `app:${a.id}` === p.in)?.url ?? 'https://none.example').host : null;
      const own = host ? tabs.filter((t) => t.url.includes(host)).slice(0, 1) : tabs;
      const tab = own.find((t) => t.id === s.active) ?? own[0];
      const now = (): WebState => (host && tab ? { ...state(), tabs: own, active: tab.id } : state());
      return { state: p.rev !== s.rev ? now() : null, frame: p.pictures !== false && tab && Number(p.frame ?? 0) < frames ? draw(tab) : null };
    }
    case 'web.view':
      if (view.width !== p.width || view.height !== p.height) frames += 1;
      view = p as unknown as WebView;
      wake();
      return ok;
    case 'web.agents': {
      if (!asked && param('download')) waitingFor = [{ id: 'agd_demo', botId: agents[0] ?? '', job: 'Get the team offsite ready', name: 'foundry-loft-menu.pdf', from: 'venuefinder.example', size: 2_516_582 }];
      asked = true;
      return { open: agents, pages: agents.map((botId) => ({ botId, url: '', title: '', control: 'bot' })), downloads: waitingFor };
    }
    case 'web.agentDownload': {
      const d = waitingFor.find((x) => x.id === p.id);
      waitingFor = waitingFor.filter((x) => x !== d);
      if (d && p.ok) downloads.unshift({ id: id(), by: { id: d.botId, name: 'Ledger' }, name: d.name, from: d.from, state: 'done', got: d.size ?? 0, total: d.size, path: `C:\\Users\\dan\\Downloads\\${d.name}`, at: ago(0) });
      changed();
      return { ok: d !== undefined };
    }
    case 'web.permit':
      permits = { ...permits, [String(p.what)]: p.to };
      return done();
    case 'web.logins':
      return { logins: tabOf(p).url.includes('portal.oaklinefencing.example') ? logins.filter((l) => l.site === 'portal.oaklinefencing.example') : [] };
    case 'web.fill':
      Object.assign(typed, { username: 'dana@northwind.example', password: 'not-a-real-password' });
      field = null;
      return done();
    case 'web.keep':
      keep = null;
      return done();
    case 'web.apps':
      return { apps };
    case 'web.app':
      if (p.do === 'remove') apps = apps.filter((a) => a.id !== p.id);
      else {
        const url = String(p.url);
        const app: WebApp = { id: new URL(url).host.replace(/[^a-z0-9]+/g, '-'), name: String(p.name), url, icon: null };
        apps = [...apps.filter((a) => a.id !== app.id), app];
      }
      return { apps };
    case 'web.open': {
      if (tabs.length === 0) return ok;
      const tab = tabFor('');
      if (p.url) open(tab, String(p.url));
      tabs.splice(p.url ? tabs.findIndex((t) => t.id === s.active) + 1 : tabs.length, 0, tab);
      if (!p.behind) s.active = tab.id;
      changed();
      return { id: tab.id };
    }
    case 'web.tab': {
      const tab = tabOf(p);
      const i = tabs.indexOf(tab);
      if (p.do === 'pick') s.active = tab.id;
      else {
        tabs.splice(i, 1);
        if (p.do === 'move') tabs.splice(Number(p.to), 0, tab);
        else {
          if (tab.url) closed.push(tab);
          if (!tabs.length) tabs.push(tabFor(''));
          if (s.active === tab.id) s.active = tabs[Math.min(i, tabs.length - 1)]!.id;
        }
      }
      return done();
    }
    case 'web.reopen': {
      const tab = closed.pop();
      if (tab) {
        tabs.push(tab);
        s.active = tab.id;
      }
      return done();
    }
    case 'web.go':
      open(tabOf(p), String(p.to));
      return done();
    case 'web.zoom':
      tabOf(p).zoom = Number(p.zoom);
      return done();
    case 'web.step':
    case 'web.retry':
      return done();
    case 'web.input': {
      const e = p.event as { kind: string; type?: string; x?: number; y?: number; key?: string; text?: string };
      const tab = tabOf(p);
      if (e.kind === 'mouse' && e.type === 'up') press(tab, e.x ?? 0, e.y ?? 0);
      else if (into && ((e.kind === 'key' && e.type === 'down' && (e.key ?? '').length === 1) || e.kind === 'text')) {
        typed[into] += e.text ?? e.key ?? '';
        field = null;
      }
      else return { cursor: 'default' };
      changed();
      return { cursor: 'default' };
    }
    case 'web.point':
      return { link: null, image: null, selected: '', editable: false, own: false };
    case 'web.copy':
      return { text: '' };
    case 'web.find':
      return { at: 0, of: 0 };
    case 'web.answer':
      ask = null;
      return done();
    case 'web.held':
      s.held = null;
      return done();
    case 'web.save':
      return { path: null };
    case 'web.download':
      downloads.length = 0;
      return done();
    case 'web.mark': {
      if (p.do === 'add') marks.push({ id: id(), name: String(p.name), url: String(p.url), icon: null });
      else {
        const i = marks.findIndex((m) => m.id === p.id);
        const m = marks[i];
        if (m && typeof p.name === 'string') m.name = p.name;
        if (m && (p.do === 'remove' || typeof p.to === 'number')) marks.splice(i, 1);
        if (m && p.do !== 'remove' && typeof p.to === 'number') marks.splice(p.to, 0, m);
      }
      return done();
    }
    case 'web.history': {
      const q = String(p.q ?? '').toLowerCase();
      return { visits: visits.filter((v) => `${v.title} ${v.url}`.toLowerCase().includes(q)).slice(0, Number(p.limit ?? 100)) };
    }
    case 'web.forget':
      visits = p.visit ? visits.filter((v) => v.id !== p.visit) : p.history ? [] : visits;
      return done();
    case 'web.set':
      Object.assign(s, p);
      return done();
    default:
      throw new Error(`the demo has no ${method}`);
  }
}
