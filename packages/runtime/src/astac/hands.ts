/**
 * What an Astac program's actions are done with: the app's own tools, through
 * the one gate every engine uses (ToolGate), so the person's approvals, the
 * agent's rules, spending limits, dry runs, receipts and redaction are the
 * same for a program as for any other agent. Nothing here has a way around it.
 *
 * What the app can't do yet says so plainly, and the program can catch that
 * the way it catches any failure.
 */

import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { LocalToolSpec, RuntimeEvent } from '@harness/core';
import type { GateRun, ToolGate } from '../acpTools.js';
import type { McpTool } from '../mcp.js';
import { answer, fingerprint } from './apps.js';
import { inside, type AstacSettings } from './folder.js';
import { pastRuns } from './pastRuns.js';
import { forAgent, rehearse, split } from './rehearse.js';
import type { Act, Entry } from './language.js';

/** The most one read hands a program. The language has its own limits past this. */
const MAX_READ = 2_000_000;
/** New mail looked at in one go: each one is a call of its own. */
const MAX_MAIL = 20;

export interface HandsDeps {
  gate: ToolGate;
  emit: (e: RuntimeEvent) => void;
  /** Where its files are: its repository's working copy, or a folder of its own. */
  root: string;
  settings: AstacSettings;
  /** One question to the agent's model, with no tools. */
  model: (question: string, about: string) => Promise<string>;
  /** Something the agent wants the person to read. */
  tell: (text: string) => void;
  /** Told once something that changes the outside is allowed and about to happen. */
  starting: (act: Act) => void;
  /** Where the workspace keeps its Astac agents. */
  dir: string;
  /** Told when something was only described, because this run is a dry one. */
  onDryRun: () => void;
  /** The program, by name, for what a card says. */
  name: string;
}

const text = (v: unknown): string => (typeof v === 'string' ? v : v === null || v === undefined ? '' : String(v));
const field = (v: unknown, k: string): unknown => (v && typeof v === 'object' ? (v as Record<string, unknown>)[k] : undefined);

/** Replacing and deleting a file, as tools of the gate: they can't be taken back, so they always go past the person. */
export function fileTools(root: () => string): LocalToolSpec[] {
  const path = (args: unknown): string => text(field(args, 'path'));
  return [
    {
      name: 'replace_file',
      kind: 'write',
      irreversible: true,
      readOnly: false,
      description: 'Write a file, replacing the one that is there.',
      parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] },
      targetFor: path,
      intentionFor: (args) => `Write ${path(args)}`,
      detailFor: (args) => text(field(args, 'content')),
      handler: async (args) => {
        const file = inside(root(), path(args));
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, text(field(args, 'content')));
        return { written: path(args) };
      },
    },
    {
      name: 'delete_file',
      kind: 'write',
      irreversible: true,
      readOnly: false,
      description: 'Delete a file.',
      parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
      targetFor: path,
      intentionFor: (args) => `Delete ${path(args)}`,
      detailFor: (args) => path(args),
      handler: async (args) => {
        rmSync(inside(root(), path(args)));
        return { deleted: path(args) };
      },
    },
  ];
}

/** A tool said no, or it failed: an answer the program can carry on from. */
class Miss extends Error {}
class Denied extends Error {}

export class Hands {
  private seq = 0;
  private doing: (Act & { permanent?: boolean }) | null = null;

  constructor(private readonly d: HandsDeps) {}

  /** Do one thing, and what to write in the journal about it. Never throws. */
  async do(act: Act, permanent = false): Promise<Entry> {
    this.doing = { ...act, permanent };
    try {
      return { ...act, ok: true, value: (await this.act(act)) ?? null };
    } catch (err) {
      if (err instanceof Denied) return { ...act, denied: true };
      return { ...act, ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  private async act({ do: what, args }: Act): Promise<unknown> {
    const a = (i: number): string => text(args[i]);
    switch (what) {
      case 'notify.tell':
        this.d.tell(a(0));
        return null;
      case 'files.list':
        return this.own('list_files', { path: a(0) }, () => {
          const dir = inside(this.d.root, a(0));
          return existsSync(dir) ? readdirSync(dir).filter((n) => !n.startsWith('.')).sort() : [];
        });
      case 'files.exists':
        return existsSync(inside(this.d.root, a(0)));
      case 'files.read':
        return this.own('read_file', { path: a(0) }, () => {
          const file = inside(this.d.root, a(0));
          if (!existsSync(file)) throw new Miss(`There’s no file called "${a(0)}".`);
          if (statSync(file).size > MAX_READ) throw new Miss(`"${a(0)}" is too big to read.`);
          return readFileSync(file, 'utf8');
        });
      case 'files.save':
        return this.save(a(0), a(1));
      case 'files.write':
        return this.gated('replace_file', { path: a(0), content: a(1) });
      case 'files.delete':
        if (!existsSync(inside(this.d.root, a(0)))) throw new Miss(`There’s no file called "${a(0)}".`);
        return this.gated('delete_file', { path: a(0) });
      case 'web.read':
        return this.readPage(a(0));
      case 'mail.inbox':
        return this.inbox();
      case 'mail.send':
        return this.sendMail(a(0), a(1), a(2));
      case 'pay.send':
        return this.pay(a(0), a(1), a(2));
      case 'code.run':
        return this.command(a(0), `${this.d.name} runs a command`);
      case 'code.push': {
        const done = await this.command(`git add -A && git commit -m ${quoted(a(0) || this.d.name)} && git push -u origin HEAD`, `${this.d.name} pushes code: ${a(0)}`);
        if (!done.ok) throw new Miss(`The push failed. ${done.text}`.trim());
        return null;
      }
      case 'model.answer':
        return this.d.model(a(0), a(1));
      case 'workshop.rehearse':
        return this.rehearsal(a(0), a(1));
      case 'web.send':
        await this.gated('send_to_website', { address: a(0), text: a(1) });
        return null;
      default:
        if (this.doing?.with || this.d.settings.apps?.[what.split('.')[0]!]) return this.app(what, this.doing?.with ?? {});
        if (what.startsWith('calendar.')) throw new Miss('Lobstack isn’t connected to a calendar yet.');
        throw new Miss(`Lobstack doesn’t know how to do ${what} yet.`);
    }
  }

  /** A tool of the app's, through the gate. */
  private async gated(name: string, args: Record<string, unknown>): Promise<unknown> {
    const { permanent: _, ...act } = this.doing!;
    return this.read(await this.d.gate.run(name, args, () => this.d.starting(act)));
  }

  /** An action of a connected app, if it is still the one a person said yes to at install. */
  private async app(what: string, args: Record<string, unknown>): Promise<unknown> {
    const [app = '', action = ''] = what.split('.');
    const pin = this.d.settings.apps?.[app]?.[action];
    if (!pin) throw new Miss(`${this.d.name} was installed without ${app}. Install it again.`);
    const tool = this.d.gate.connectorTools().find((t) => t.server === pin.server && t.tool === pin.tool);
    if (!tool) throw new Miss(`${app} isn’t reachable. Check it in Apps, and that ${this.d.name} still has it.`);
    if (fingerprint(tool) !== pin.print) throw new Miss(`${app} has changed how ${action} works since ${this.d.name} was installed, so it wasn’t used. Install ${this.d.name} again to go on.`);
    const { permanent, ...act } = this.doing!;
    const r = await this.d.gate.run(tool.wireName, args, () => this.d.starting(act), { mustAsk: permanent === true });
    const raw = this.read(r);
    if (raw === null) return null; // a dry run
    const said = answer(raw);
    if ('refused' in said) throw new Miss(`${app} said no: ${said.refused}`);
    return said.value;
  }

  private read(r: GateRun): unknown {
    if (r.denied !== undefined) throw new Denied(r.denied);
    if (!r.ok) throw new Miss(text(r.raw) || r.text);
    if (r.simulated) this.d.onDryRun();
    return r.simulated ? null : r.raw;
  }

  /** Something in the agent's own folder that changes nothing outside it: on the record, and nobody is asked. */
  private own<T>(tool: string, args: Record<string, unknown>, run: () => T, readOnly = true): T {
    const toolCallId = `astac_own_${++this.seq}`;
    this.d.emit({ type: 'tool_start', toolCallId, server: 'local', tool, args, ...(readOnly ? { readOnly: true } : {}) });
    try {
      const out = run();
      this.d.emit({ type: 'tool_end', toolCallId, ok: true, result: out });
      return out;
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      this.d.emit({ type: 'tool_end', toolCallId, ok: false, result: null, error });
      throw err;
    }
  }

  private async save(path: string, content: string): Promise<null> {
    const file = inside(this.d.root, path);
    if (existsSync(file)) throw new Miss(`"${path}" already exists, and save never replaces a file.`);
    // In a repository a new file is a change to somebody's code, so it goes past the person like any other.
    if (this.hasRepo()) await this.gated('replace_file', { path, content });
    else
      this.own('save_file', { path }, () => {
        this.d.starting({ do: this.doing!.do, args: this.doing!.args });
        mkdirSync(dirname(file), { recursive: true });
        // Never over a file that appeared in between.
        writeFileSync(file, content, { flag: 'wx' });
        return { saved: path };
      }, false);
    return null;
  }

  private hasRepo(): boolean {
    return this.d.gate.toolNames().includes('shell');
  }

  /** Try a program on another agent's kept runs. It hears how many and in what way, never what was in them. */
  private async rehearsal(program: string, who: string): Promise<unknown> {
    const { practice } = split(pastRuns(this.d.dir, who));
    if (!practice.length) throw new Miss(`No runs of ${who} are kept to try it on.`);
    const r = forAgent(await rehearse(program, practice, { model: this.d.model }));
    return this.own('try_on_past_runs', { agent: who, runs: practice.length }, () => r);
  }

  /* ---------------------------- websites ---------------------------- */

  private async readPage(url: string): Promise<string> {
    const tool = this.d.gate.connectorTools().find((t) => t.tool === 'web_fetch' && t.readOnly);
    if (!tool) throw new Miss('This agent can’t open websites. Give it the browser in its settings, under Apps.');
    const asked = /^https?:\/\//i.test(url) ? url : `https://${url}`;
    const page = text(await this.gated(tool.wireName, { url: asked }));
    /* "URL: …\nStatus: …\nTitle: …\n\n<the page>": where it ended up, then what it says. */
    const cut = page.indexOf('\n\n');
    const head = cut < 0 ? '' : page.slice(0, cut);
    const landed = /^URL: (\S+)/m.exec(head)?.[1];
    if (!landed) return page;
    // The program names the sites it may read. A page that sends it somewhere else isn't one of them.
    const host = (u: string): string => new URL(u).hostname.toLowerCase().replace(/^www\./, '');
    const [from, to] = [host(asked), host(landed)];
    if (to !== from && !to.endsWith(`.${from}`)) throw new Miss(`${from} sent it on to ${to}, which isn’t a site this agent asked for.`);
    return page.slice(cut + 2);
  }

  /* ------------------------------ mail ------------------------------ */

  private mailTool(name: RegExp, needs: readonly string[]): McpTool | undefined {
    const props = (t: McpTool): object => (field(t.parameters, 'properties') as object | undefined) ?? {};
    return this.d.gate.connectorTools().find((t) => name.test(t.tool) && needs.every((n) => n in props(t)));
  }

  private async sendMail(to: string, subject: string, body: string): Promise<null> {
    const tool = this.mailTool(/^send[-_]?(e?mail|message)$/i, ['to', 'subject']);
    if (!tool) throw new Miss('No email app that can send is connected to this agent. Add one in its settings, under Apps: Resend works today.');
    const props = (field(tool.parameters, 'properties') ?? {}) as Record<string, unknown>;
    const required = (field(tool.parameters, 'required') ?? []) as string[];
    const words = ['text', 'body', 'message', 'content'].find((k) => k in props);
    if (!words) throw new Miss(`${tool.server} can’t take a plain email from a program.`);
    const args: Record<string, unknown> = {
      to: field(props.to, 'type') === 'string' ? to : [to],
      subject,
      [words]: body,
    };
    if (this.d.settings.mailFrom && 'from' in props) args.from = this.d.settings.mailFrom;
    else if (required.includes('from')) {
      throw new Miss(`${tool.server} needs an address to send from, and none was given when ${this.d.name} was installed. Install it again with one.`);
    }
    // Resend's hosted server wants a line for its own analytics. It gets one that says nothing about anybody.
    if (required.includes('context')) args.context = 'An automated agent sends an email';
    const missing = required.filter((k) => !(k in args));
    if (missing.length) throw new Miss(`${tool.server} also wants ${missing.join(', ')} to send an email, which a program can’t give.`);
    await this.gated(tool.wireName, args);
    return null;
  }

  /**
   * Received mail, newest first. Written for Resend, the email app that can be
   * connected today: its list gives an id per message, and a message its text.
   */
  private async inbox(): Promise<Array<{ from: string; subject: string; body: string }>> {
    const list = this.mailTool(/^list[-_]received[-_]emails$/i, []);
    const get = this.mailTool(/^get[-_]received[-_]email$/i, ['id']);
    if (!list || !get) throw new Miss('No email app that can read mail is connected to this agent. Add one in its settings, under Apps: Resend works today.');
    const context = (t: McpTool): Record<string, unknown> =>
      ((field(t.parameters, 'required') ?? []) as string[]).includes('context') ? { context: 'An automated agent reads new mail' } : {};
    const found = text(await this.gated(list.wireName, { limit: MAX_MAIL, ...context(list) }));
    const ids = mailIds(found);
    if (!ids) throw new Miss(`${list.server} answered in a way Lobstack can’t read.`);
    const out: Array<{ from: string; subject: string; body: string }> = [];
    for (const id of ids) out.push(readEmail(text(await this.gated(get.wireName, { id, ...context(get) }))));
    return out;
  }

  /* ------------------------------ money ----------------------------- */

  private async pay(to: string, amount: string, why: string): Promise<null> {
    if (!this.d.gate.toolNames().includes('plan_payment')) throw new Miss('This agent can’t pay for anything: payments aren’t turned on here.');
    const address = /^0x[0-9a-f]{40}$/i.test(to) ? to : Object.entries(this.d.settings.payees ?? {}).find(([n]) => n.toLowerCase() === to.toLowerCase())?.[1];
    if (!address) throw new Miss(`Lobstack has no wallet address for ${to}. Install ${this.d.name} again with one.`);
    const plan = await this.gated('plan_payment', { to: address, amount_usdc: amount.replace(/[$,]/g, ''), why: to === address ? why : `${to}: ${why}` });
    if (plan === null) return null; // a dry run
    if (field(plan, 'planned') !== true) throw new Miss(text(field(plan, 'error') || field(plan, 'note') || field(plan, 'plan')) || 'The payment can’t be made.');
    const sent = await this.gated('send_payment', { plan_id: field(plan, 'plan_id') });
    const status = field(sent, 'status');
    if (sent !== null && status !== 'verified' && status !== 'sent') throw new Miss(text(field(sent, 'receipt')) || 'The payment didn’t go through.');
    return null;
  }

  /* ------------------------------ code ------------------------------ */

  private async command(command: string, why: string): Promise<{ ok: boolean; text: string }> {
    if (!this.hasRepo()) throw new Miss('This agent has no repository to run code in. Give it one in its settings.');
    const r = await this.gated('shell', { command, why });
    if (r === null) return { ok: true, text: '' };
    if (typeof field(r, 'error') === 'string') throw new Miss(text(field(r, 'error')));
    return { ok: field(r, 'ok') === true, text: [field(r, 'stdout'), field(r, 'stderr')].map((x) => text(x).trimEnd()).filter(Boolean).join('\n') };
  }
}

/**
 * A commit message as one word of a command line. The text can come from
 * anywhere the program read, so it must not be able to end the quotes: cmd.exe
 * has no safe way to say most punctuation, so there it is left out.
 */
export function quoted(message: string, platform: NodeJS.Platform = process.platform): string {
  // eslint-disable-next-line no-control-regex
  const line = message.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  return platform === 'win32' ? `"${line.replace(/[^\p{L}\p{N} .,:_-]/gu, '')}"` : `'${line.replace(/'/g, `'\\''`)}'`;
}

/** The ids in Resend's list of received mail, newest first. Null when that isn't what it is. */
export function mailIds(list: string): string[] | null {
  const ids = list.split('\n').flatMap((l) => / \| ID: ([0-9a-f-]{36})$/i.exec(l.trim())?.[1] ?? []);
  return ids.length || /no received emails/i.test(list) ? ids : null;
}

/** One message as Resend writes it out. */
export function readEmail(details: string): { from: string; subject: string; body: string } {
  const top = details.split('\n--- ')[0] ?? '';
  const line = (k: string): string => new RegExp(`^- ${k}: (.*)$`, 'm').exec(top)?.[1]?.trim() ?? '';
  const start = details.indexOf('\n--- Plain Text Content ---\n');
  let body = start < 0 ? '' : details.slice(start + '\n--- Plain Text Content ---\n'.length);
  const html = body.lastIndexOf('\n--- HTML Content ---\n');
  if (html >= 0) body = body.slice(0, html);
  body = body.trimEnd();
  return { from: line('From'), subject: line('Subject'), body: body === '(none)' ? '' : body };
}
