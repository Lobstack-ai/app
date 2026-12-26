/**
 * Connected apps, as an Astac program sees them.
 *
 * A program declares the actions it uses (`app slack { fn list_channels(…) … }`),
 * so what it can do is in the program, for a person to read. When it is
 * installed, each declared action is matched with the real one: it exists, it
 * takes what the program gives it, and anything that doesn't only read is
 * marked `!`. What was matched is kept, and looked at again before every use:
 * an app whose action has changed since is not called until a person has
 * installed the program again.
 */

import { createHash } from 'node:crypto';

/** One of a connector's tools, with whether it is known to only read. */
export interface AppTool {
  server: string;
  tool: string;
  description: string;
  parameters: unknown;
  readOnly: boolean;
}

/** The real action behind a declared one, as it was at install. */
export interface AppPin {
  server: string;
  tool: string;
  print: string;
}

export interface DeclaredApp {
  name: string;
  actions: Array<{ name: string; permanent: boolean; with: string[] }>;
}

type Schema = Record<string, unknown>;
const obj = (v: unknown): Schema => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Schema) : {});
const names = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** A tool's name as the language can write it, without the app's own name in front. */
export function actionName(app: string, tool: string): string {
  const plain = tool.replace(/[^A-Za-z0-9_]/g, '_');
  const short = plain.replace(new RegExp(`^(${app}|API)_+`, 'i'), '');
  return /^[A-Za-z_]/.test(short) ? short : plain;
}

function find(app: string, action: string, tools: readonly AppTool[]): AppTool | undefined {
  return tools.find((t) => t.tool.replace(/[^A-Za-z0-9_]/g, '_') === action) ?? tools.find((t) => actionName(app, t.tool) === action);
}

/**
 * What an action takes: each thing's name, its kind, and which are required.
 * Not the words about them, and not what is inside a nested one: those can
 * change, here or there, without it mattering, and a call that no longer fits
 * is refused by the gate before anybody is asked.
 */
export function fingerprint(t: Pick<AppTool, 'tool' | 'parameters'>): string {
  const schema = obj(t.parameters);
  const takes = Object.entries(obj(schema.properties)).map(([k, s]) => `${k}:${typeOf(s)}`);
  return createHash('sha256').update(JSON.stringify([t.tool, takes.sort(), names(schema.required).sort()])).digest('hex').slice(0, 24);
}

/** Match a program's declarations with the real app. Problems are written for whoever wrote the program. */
export function match(app: DeclaredApp, label: string, tools: readonly AppTool[]): { pins: Record<string, AppPin>; problems: string[] } {
  const pins: Record<string, AppPin> = {};
  const problems: string[] = [];
  for (const a of app.actions) {
    const t = find(app.name, a.name, tools);
    if (!t) {
      const near = tools.map((x) => actionName(app.name, x.tool)).filter((n) => a.name.split('_').some((w) => w.length > 3 && n.includes(w)));
      problems.push(`${label} has no action called ${a.name}.${near.length ? ` It has: ${near.slice(0, 8).join(', ')}.` : ' describe_app lists what it has.'}`);
      continue;
    }
    if (!t.readOnly && !a.permanent) problems.push(`${app.name}.${a.name} does more than read, or doesn’t say it only reads. Declare it as ${a.name}! and call it inside ask.`);
    const takes = obj(obj(t.parameters).properties);
    for (const w of a.with) if (!(w in takes)) problems.push(`${app.name}.${a.name} doesn’t take anything called ${w}. It takes: ${Object.keys(takes).join(', ') || 'nothing'}.`);
    for (const r of names(obj(t.parameters).required)) if (!a.with.includes(r)) problems.push(`${app.name}.${a.name} also needs ${r}.`);
    pins[a.name] = { server: t.server, tool: t.tool, print: fingerprint(t) };
  }
  return { pins, problems };
}

function typeOf(s: unknown): string {
  const x = obj(s);
  const type = Array.isArray(x.type) ? x.type.find((t) => t !== 'null') : x.type;
  if (type === 'string') return 'Text';
  if (type === 'integer') return 'Int';
  if (type === 'number') return 'Float';
  if (type === 'boolean') return 'Bool';
  if (type === 'array') return `List[${typeOf(x.items)}]`;
  return 'Data';
}

/** The details of a nested value, short enough to read. */
const shape = (s: unknown): string => {
  const t = JSON.stringify(s);
  return t.length > 700 ? `${t.slice(0, 700)}…` : t;
};

const MANY = 30;

/** An app's actions written as Astac, for a model to copy the ones it needs from. */
export function describe(app: string, label: string, tools: readonly AppTool[], looking: string): string {
  const words = looking.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = words.length ? tools.filter((t) => words.some((w) => `${t.tool} ${t.description}`.toLowerCase().includes(w))) : [...tools];
  if (!hits.length) return `Nothing in ${label} matches "${looking}". Its actions: ${tools.map((t) => actionName(app, t.tool)).join(', ')}.`;
  if (hits.length > MANY) {
    return `${label} has ${tools.length} actions. Ask again with a word or two in "looking_for" to see what one takes.\n${hits.map((t) => `${actionName(app, t.tool)}${t.readOnly ? '' : '!'}`).join(', ')}`;
  }
  const lines = hits.flatMap((t) => {
    const schema = obj(t.parameters);
    const needs = names(schema.required);
    const all = Object.entries(obj(schema.properties));
    const one = (k: string, s: unknown): string => `${k}: ${typeOf(s)}`;
    const extra = all.filter(([k]) => !needs.includes(k));
    const nested = all.filter(([, s]) => /Data/.test(typeOf(s)));
    const choices = all.flatMap(([k, s]) => (Array.isArray(obj(s).enum) ? [`${k} is one of ${(obj(s).enum as unknown[]).slice(0, 12).join(', ')}`] : []));
    return [
      `  // ${t.description.replace(/\s+/g, ' ').trim().slice(0, 200)}`,
      ...(extra.length ? [`  // can also take: ${extra.map(([k, s]) => one(k, s)).join(', ')}`] : []),
      ...choices.map((c) => `  // ${c}`),
      ...nested.map(([k, s]) => `  // ${k} is a type of your own, shaped like ${shape(s)}`),
      `  fn ${actionName(app, t.tool)}${t.readOnly ? '' : '!'}(${all.filter(([k]) => needs.includes(k)).map(([k, s]) => one(k, s)).join(', ')}) -> Data`,
    ];
  });
  return `app ${app} {\n${lines.join('\n')}\n}`;
}

/**
 * What an app sent back. JSON as it is, and words when it isn't. Some apps
 * answer "it worked" and put the refusal inside, so those are failures too.
 */
export function answer(raw: unknown): { value: unknown } | { refused: string } {
  let v = raw;
  if (typeof raw === 'string') {
    try {
      v = JSON.parse(raw);
    } catch {
      return { value: raw };
    }
  }
  const o = obj(v);
  const said = [o.message, o.error, obj(o.error).message].find((x): x is string => typeof x === 'string');
  if ((o.ok === false && 'error' in o) || o.object === 'error' || o.status === 'error') return { refused: said ?? 'The app said it didn’t work.' };
  return { value: v };
}
