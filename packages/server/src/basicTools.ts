/**
 * What every agent on LobstackOS has, in every run: the clock, what this
 * computer is and how busy it is, alarms, a line on the person's screen, and
 * its sound and brightness.
 *
 * WHY THEY ARE NEVER TAKEN AWAY (Brandon, 2026-12-30). A scheduled agent asked
 * a website what time it was, because it had no clock and its schedule had
 * been saved without the file tools. An agent that lives in an operating
 * system has what the operating system has. toolFamilies.ts `ALWAYS_TOOLS`
 * holds that for these and for files; what they may touch is still the
 * person's to say, at the approval gate.
 *
 * Nothing here says where the computer is or who owns it: no serial number,
 * network name or address.
 */
import { cpus, freemem, hostname, totalmem, uptime, platform as osPlatform, release } from 'node:os';
import { ALARM_REPEATS, type Alarm, type AlarmRepeat, type ComputerAbout, type ComputerState, type EnergyState, type LocalToolSpec, type MachineLoad } from '@harness/core';
import { readTime, wallClock, type Alarms } from './alarms.js';
import { redact } from './vault.js';

/** This computer, as the daemon already knows it for Settings and Work. Every part may be missing. */
export interface ThisComputer {
  /** It is a computer in Lobstack Cloud: nobody sits in front of it. */
  inCloud?: boolean;
  about?(): Promise<Partial<ComputerAbout>>;
  load?(): Promise<MachineLoad>;
  state?(): Promise<ComputerState>;
  battery?(): Promise<EnergyState['battery']>;
  setSound?(change: { level?: number; muted?: boolean }): Promise<void>;
  setBrightness?(level: number): Promise<void>;
}

export interface BasicToolsContext {
  botName: string;
  zone: () => string;
  computer?: ThisComputer | undefined;
  alarms?: Alarms | undefined;
  botId: string;
  threadId: string;
  now?: () => Date;
  /** Puts one line in front of the person. */
  tell: (text: string) => void;
  /** How many this run has told already. */
  told: () => number;
  /** Agents working now, by name, and what is waiting for a yes. */
  working: () => { agents: string[]; waiting: number };
  /** True in a dry run: say what would happen and do nothing. */
  isDry: () => boolean;
}

/** A run may interrupt this often. After that the words belong in its reply. */
export const TELLS_PER_RUN = 3;

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
const gb = (bytes: number): number => Math.round((bytes / 1024 ** 3) * 10) / 10;
const quiet = async <T>(p: Promise<T> | undefined): Promise<T | null> => (p ? p.catch(() => null) : null);

const two = (n: number): string => String(n).padStart(2, '0');

/** "+05:30", for a zone at a moment. */
export function offsetOf(at: Date, zone: string): string {
  const w = wallClock(at, zone);
  const mins = Math.round((Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute) - Math.floor(at.getTime() / 60_000) * 60_000) / 60_000);
  return `${mins < 0 ? '-' : '+'}${two(Math.floor(Math.abs(mins) / 60))}:${two(Math.abs(mins) % 60)}`;
}

/** The moment, every way an agent is likely to need it. */
export function clockAt(at: Date, zone: string): { now: string; iso: string; date: string; time: string; weekday: string; timeZone: string; utc: string; unix: number } {
  const w = wallClock(at, zone);
  const words = (o: Intl.DateTimeFormatOptions): string => new Intl.DateTimeFormat('en-US', { timeZone: zone, ...o }).format(at);
  const seconds = two(at.getUTCSeconds());
  const date = `${w.year}-${two(w.month)}-${two(w.day)}`;
  return {
    now: words({ weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }),
    iso: `${date}T${two(w.hour)}:${two(w.minute)}:${seconds}${offsetOf(at, zone)}`,
    date,
    time: `${two(w.hour)}:${two(w.minute)}:${seconds}`,
    weekday: words({ weekday: 'long' }),
    timeZone: zone,
    utc: at.toISOString(),
    unix: Math.floor(at.getTime() / 1000),
  };
}

/** The line every turn starts from, so nobody has to ask for the time to know the day. */
export const nowLine = (at: Date, zone: string): string => `_(This computer's clock: ${clockAt(at, zone).now}, ${zone}.)_`;

const lengthOf = (seconds: number): string => {
  const d = Math.floor(seconds / 86_400);
  const h = Math.floor((seconds % 86_400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return [d ? `${d} day${d === 1 ? '' : 's'}` : '', h ? `${h} hour${h === 1 ? '' : 's'}` : '', m || (!d && !h) ? `${m} minute${m === 1 ? '' : 's'}` : ''].filter(Boolean).join(' ');
};

export function buildBasicTools(ctx: BasicToolsContext): LocalToolSpec[] {
  const now = (): Date => ctx.now?.() ?? new Date();
  const zoneOf = (raw: unknown): string => {
    const z = str(raw).trim();
    if (!z) return ctx.zone();
    new Intl.DateTimeFormat('en-US', { timeZone: z });
    return z;
  };
  const shown = (a: Alarm): Record<string, unknown> => ({ id: a.id, label: a.label, rings: clockAt(new Date(a.at), a.timezone).now, at: a.at, repeat: a.repeat, ...(a.then ? { then: a.then } : {}) });
  /** `at` or `in_minutes`, as the moment it means. */
  const when = (a: Record<string, unknown>): Date => {
    const mins = Number(a['in_minutes']);
    if (a['in_minutes'] !== undefined && a['in_minutes'] !== null && a['in_minutes'] !== '') {
      if (!Number.isFinite(mins) || mins <= 0) throw new Error('in_minutes is a number above zero.');
      return new Date(now().getTime() + mins * 60_000);
    }
    return readTime(str(a['at']), ctx.zone(), now());
  };
  const refusing = async (go: () => Promise<unknown> | unknown): Promise<unknown> => {
    try {
      return await go();
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  };
  const WHEN = {
    at: { type: 'string', description: 'When, on the person\'s clock: "7:30 am", "19:30", or a day and time, "2027-01-04 09:00".' },
    in_minutes: { type: 'number', description: 'Instead of "at": this many minutes from now. 0.5 is thirty seconds.' },
  };

  const tools: LocalToolSpec[] = [
    {
      name: 'clock',
      description:
        'The date and time right now, from this computer\'s own clock, in the person\'s time zone or another one. Use it for the exact time, ' +
        'after a long job, or for somewhere else in the world. Never look the time up on a website.',
      readOnly: true,
      parameters: { type: 'object', properties: { time_zone: { type: 'string', description: 'Optional: another place\'s zone, like "Asia/Tokyo".' } } },
      handler: (args) =>
        refusing(() => {
          try {
            return clockAt(now(), zoneOf(obj(args)['time_zone']));
          } catch {
            return { ok: false, error: `${str(obj(args)['time_zone'])} is not a time zone. They look like "Europe/London".` };
          }
        }),
    },
    {
      name: 'this_computer',
      description:
        'What the computer you run on is made of and how busy it is now: processor, memory, graphics, disk space, battery, how long it has been ' +
        'on, the programs using the most, and which agents are working. Read it before heavy work, or when the person asks why it is slow.',
      readOnly: true,
      parameters: { type: 'object', properties: {} },
      handler: async () => {
        const c = ctx.computer;
        const [about, load, state, battery] = await Promise.all([quiet(c?.about?.()), quiet(c?.load?.()), quiet(c?.state?.()), quiet(c?.battery?.())]);
        const chips = cpus();
        const space = load?.disk ?? about?.disk ?? null;
        const total = load?.memory.total ?? totalmem();
        const used = load?.memory.used ?? total - freemem();
        const { agents, waiting } = ctx.working();
        return {
          name: about?.name ?? hostname(),
          where: c?.inCloud ? 'Lobstack Cloud. The person opens it in a browser, and it works day and night' : 'The person’s own computer',
          system: about?.os ?? `${osPlatform()} ${release()}`,
          processor: { name: about?.cpu?.name ?? load?.cpu.model ?? chips[0]?.model.trim() ?? 'Unknown', threads: about?.cpu?.threads ?? chips.length, ...(load ? { busyPercent: Math.round(load.cpu.percent) } : {}) },
          memoryGb: { total: gb(total), used: gb(used), free: gb(total - used) },
          graphics: about?.graphics ?? [],
          ...(load?.gpu ? { graphicsBusyPercent: Math.round(load.gpu.percent) } : {}),
          ...(space ? { diskGb: { total: gb(space.total), free: gb(space.free) } } : {}),
          ...(battery ? { battery: { percent: battery.percent, charging: battery.charging, pluggedIn: battery.plugged, ...(battery.minutes ? { minutesLeft: battery.minutes } : {}) } } : {}),
          ...(state?.sound ? { sound: { volume: state.sound.level, muted: state.sound.muted } } : {}),
          ...(state?.brightness ? { brightness: state.brightness.level } : {}),
          onFor: lengthOf(load?.upFor ?? uptime()),
          ...(load ? { busiest: [...load.programs].sort((a, b) => b.cpu - a.cpu || b.memory - a.memory).slice(0, 8).map((x) => ({ name: x.name, processorPercent: Math.round(x.cpu), memoryGb: gb(x.memory) })) } : {}),
          agentsWorking: agents,
          waitingForAYes: waiting,
        };
      },
    },
    {
      name: 'notify_person',
      description:
        'Show the person one line on their screen now, with a sound, wherever they are in LobstackOS. For something they would want to stop for: ' +
        'the thing they were waiting on happened, or something is wrong. What you found out belongs in your reply, not here.',
      readOnly: true,
      parameters: { type: 'object', properties: { text: { type: 'string', description: 'One short line: "The backup finished."' } }, required: ['text'] },
      handler: async (args) => {
        const text = redact(str(obj(args)['text'])).replace(/\s+/g, ' ').trim().slice(0, 200);
        if (!text) return { ok: false, error: 'Say what to show.' };
        if (ctx.told() >= TELLS_PER_RUN) return { ok: false, error: `You have shown ${TELLS_PER_RUN} in this run already. Put the rest in your reply.` };
        if (ctx.isDry()) return { ok: true, wouldShow: text };
        ctx.tell(text);
        return { ok: true, shown: text };
      },
    },
  ];

  const alarms = ctx.alarms;
  if (alarms) {
    tools.push(
      {
        name: 'set_alarm',
        description:
          'Set an alarm, a timer or a reminder. It rings on the person\'s screen at that time and says your label, even if this conversation is ' +
          'closed. It does not start you again: for that, use follow_up. Say back the exact time it will ring.',
        readOnly: true,
        parameters: {
          type: 'object',
          properties: { label: { type: 'string', description: 'What it says when it rings: "Call the bank".' }, ...WHEN, repeat: { type: 'string', enum: [...ALARM_REPEATS], description: 'Default: once.' } },
          required: ['label'],
        },
        handler: (args) =>
          refusing(() => {
            const a = obj(args);
            const at = when(a);
            if (ctx.isDry()) return { ok: true, wouldRing: clockAt(at, ctx.zone()).now };
            return { ok: true, ...shown(alarms.set({ label: str(a['label']), at, repeat: (str(a['repeat']) || 'once') as AlarmRepeat, botId: ctx.botId, threadId: ctx.threadId })) };
          }),
      },
      {
        name: 'list_alarms',
        description: 'Every alarm, timer, reminder and follow-up that is set on this computer, soonest first: yours, other agents\' and the person\'s own.',
        readOnly: true,
        parameters: { type: 'object', properties: {} },
        handler: async () => ({ alarms: alarms.list().filter((a) => a.state === 'set').map((a) => ({ ...shown(a), yours: a.botId === ctx.botId })) }),
      },
      {
        name: 'cancel_alarm',
        description: 'Turn off an alarm or a follow-up you set. The person\'s own, and other agents\', are theirs to turn off.',
        readOnly: true,
        parameters: { type: 'object', properties: { id: { type: 'string', description: 'Its id, from list_alarms.' } }, required: ['id'] },
        handler: (args) =>
          refusing(() => {
            const a = alarms.list().find((x) => x.id === str(obj(args)['id']).trim());
            if (!a) return { ok: false, error: 'There is no alarm like that. list_alarms shows them.' };
            if (a.botId !== ctx.botId) return { ok: false, error: `“${a.label}” is not yours to turn off.` };
            if (ctx.isDry()) return { ok: true, wouldTurnOff: a.label };
            alarms.off(a.id);
            return { ok: true, off: a.label };
          }),
      },
      {
        name: 'follow_up',
        description:
          'Come back to this yourself, once, later: at that time you start again in this conversation and do what you wrote. For "check again in an ' +
          'hour" or "tell me tomorrow if it moved". For something regular, use save_routine. The person is asked before it is set.',
        readOnly: false,
        parameters: {
          type: 'object',
          properties: { title: { type: 'string', description: 'A few words: "Check the build again".' }, do: { type: 'string', description: 'What to do then, complete enough to follow with nobody there.' }, ...WHEN },
          required: ['title', 'do'],
        },
        targetFor: (args) => `follow_up:${str(obj(args)['at']) || str(obj(args)['in_minutes'])}:${str(obj(args)['do']).slice(0, 200)}`,
        intentionFor: (args) => {
          try {
            return `${ctx.botName} wants to come back to this ${clockAt(when(obj(args)), ctx.zone()).now}`;
          } catch {
            return `${ctx.botName} wants to come back to this later`;
          }
        },
        detailFor: (args) => {
          when(obj(args));
          return `${str(obj(args)['title'])}\n\n${str(obj(args)['do'])}`;
        },
        handler: (args) =>
          refusing(() => {
            const a = obj(args);
            const what = str(a['do']).trim();
            if (!what) return { ok: false, error: 'Say what to do then.' };
            return { ok: true, ...shown(alarms.set({ label: str(a['title']), at: when(a), botId: ctx.botId, threadId: ctx.threadId, then: what })) };
          }),
      },
    );
  }

  const { setSound, setBrightness } = ctx.computer ?? {};
  if (setSound || setBrightness) {
    tools.push({
      name: 'set_sound_and_brightness',
      description: 'Turn this computer\'s volume or screen brightness up or down, or mute it, when the person asks you to.',
      readOnly: false,
      parameters: { type: 'object', properties: { volume: { type: 'number', description: '0 to 100.' }, muted: { type: 'boolean' }, brightness: { type: 'number', description: '5 to 100.' } } },
      intentionFor: (args) => {
        const a = obj(args);
        const parts = [a['muted'] === true ? 'mute this computer' : a['muted'] === false ? 'turn the sound back on' : '', a['volume'] !== undefined ? `set the volume to ${Math.round(Number(a['volume']))}%` : '', a['brightness'] !== undefined ? `set the brightness to ${Math.round(Number(a['brightness']))}%` : ''].filter(Boolean);
        return `${ctx.botName} wants to ${parts.join(' and ') || 'change this computer’s sound'}`;
      },
      handler: (args) =>
        refusing(async () => {
          const a = obj(args);
          const pct = (v: unknown, low: number): number => {
            const n = Number(v);
            if (!Number.isFinite(n)) throw new Error('A level is a number from 0 to 100.');
            return Math.min(100, Math.max(low, Math.round(n)));
          };
          const done: Record<string, unknown> = {};
          if (a['volume'] !== undefined || typeof a['muted'] === 'boolean') {
            if (!setSound) return { ok: false, error: 'This computer doesn’t let its sound be changed from here.' };
            const change = { ...(a['volume'] !== undefined ? { level: pct(a['volume'], 0) } : {}), ...(typeof a['muted'] === 'boolean' ? { muted: a['muted'] } : {}) };
            await setSound(change);
            Object.assign(done, change);
          }
          if (a['brightness'] !== undefined) {
            if (!setBrightness) return { ok: false, error: 'This screen’s brightness can’t be changed from here.' };
            const to = pct(a['brightness'], 5);
            await setBrightness(to);
            done['brightness'] = to;
          }
          return Object.keys(done).length > 0 ? { ok: true, ...done } : { ok: false, error: 'Say what to change: volume, muted or brightness.' };
        }),
    });
  }
  return tools;
}
