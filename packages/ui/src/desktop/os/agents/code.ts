import { cleanAccess, type Bot, type Routine } from '@harness/core';
import { readCron } from './autoWords.js';

/** An agent written out in Astac, from what its page says it may do. The same words the design's own page writes. */

const DAY: Record<string, string> = { weekday: 'weekday', day: 'day', '1': 'monday', '2': 'tuesday', '3': 'wednesday', '4': 'thursday', '5': 'friday', '6': 'saturday', '0': 'sunday' };
export const programName = (name: string): string => {
  const id = name.replace(/[^A-Za-z0-9]/g, '');
  return /^[A-Za-z]/.test(id) ? id.charAt(0).toUpperCase() + id.slice(1) : `Agent${id}`;
};

export function inAstac(bot: Pick<Bot, 'name' | 'access'>, routine?: Pick<Routine, 'scheduleCron'> | null): string {
  const a = cleanAccess(bot.access);
  const id = programName(bot.name);
  const mail = a.mail !== 'none';
  const files = a.files !== 'none';
  const saves = a.files === 'save';
  const calendar = a.calendar !== 'none';
  const sends = mail && a.send === 'ask';
  const slug = bot.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'agent';
  const uses = [mail && 'mail', files && 'files', calendar && 'calendar', 'clock'].filter(Boolean).join(', ');
  const at = readCron(routine?.scheduleCron ?? null);
  const runs = at ? `every ${DAY[at.days]} at ${Math.floor(at.h)}:${String(Math.round((at.h % 1) * 60)).padStart(2, '0')}` : null;
  const lines = [
    mail ? `    let inbox = mail.inbox()\n    var lines: List[Text] = ["{inbox.len()} emails on {clock.today()}"]\n    for e in inbox {\n      lines.push("- {e.from}: {e.subject}")\n    }` : `    var lines: List[Text] = ["${id}, {clock.today()}"]`,
    calendar ? '    for ev in calendar.events(clock.today()) {\n      lines.push("- {ev.time} {ev.title}")\n    }' : '',
    !mail && files ? '    lines.push("{files.list("notes").len()} notes")' : '',
    mail && saves ? `    files.save("notes/${slug}-{clock.today()}.txt", lines.join("\\n"))` : '',
    '    print(lines.join("\\n"))',
    sends ? '\n    for e in inbox {\n      ask "Send a reply to {e.from} about \\"{e.subject}\\"?" {\n        mail.send!(e.from, "Re: {e.subject}", "Thanks, I\'ll get back to you today.")\n      }\n    }' : '',
  ].filter(Boolean);
  return `// ${bot.name}, written from its page in Agents.\n${sends ? '// Sending waits for your yes. Reading and saving notes don’t.\n' : '// It can’t send or pay anything, so it never needs to ask.\n'}\nagent ${id} {\n  uses ${uses}\n${runs ? `  runs "${runs}"\n` : ''}\n  fn main() {\n${lines.join('\n')}\n  }\n}\n`;
}
