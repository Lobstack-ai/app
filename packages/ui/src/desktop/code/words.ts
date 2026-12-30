import type { Problem } from './session.js';

/** What a coding agent is told with each thing you ask in Lobstack Code, and your own words back out of it. */

export type Mode = 'Agent' | 'Ask' | 'Plan';
export interface Attached {
  path: string;
  /** The lines picked in the editor, when some are. */
  from?: number;
  to?: number;
  text?: string;
}

/** Between what the person wrote and what Lobstack Code adds for the agent. */
const MARK = '\n\n---\nIn Lobstack Code, ';
export const theirWords = (body: string): string => body.split(MARK)[0]!;

const MODES: Record<Mode, string> = {
  Agent:
    'You work in your own copy of the project. If they asked a question, answer it and change nothing. If they asked for a change, make it there now, whole and working, as small as it can be: read what is there first, then edit the files with your file tools, without asking before each edit. Put every change to one file in one edit_file call. ' +
    'Then run the tests or the checker on it yourself, and fix what they find, before you answer: never hand back something you haven’t tried. ' +
    'If they asked for a plan or anything else to read, write it in your answer, where they can see it. ' +
    'They see each file you changed and say yes or no to it, so don’t commit or push, and don’t paste the code into your answer. End with one or two sentences: what you made or changed, and how to try it.',
  Ask: 'Answer the question. Don’t change any file.',
  Plan: 'Write a short plan in your answer: what you would change, file by file, and anything you need to know from them. Don’t change any file.',
};
const ASTAC =
  'Astac (.astc files) is Lobstack’s own language for agents. It is newer than what you were taught, so don’t guess at it: call astac_guide before you read or write any, once in a conversation, and check every program with check_astac_program, giving it the file’s path, fixing what it finds, before you say it is done. ' +
  'When they ask for something in Astac, write it in Astac, never in another language. They try it with Run and Test above the editor, and install it from there.';

/** A file this long is read from its copy. A shorter one goes along, so the first answer doesn't wait for a look. */
const SENT = 6_000;
const fenced = (path: string, text: string): string => `\`\`\`${/\.([a-z0-9]+)$/i.exec(path)?.[1] ?? ''}\n${text}\n\`\`\``;

export interface Around {
  /** The file in front, and what is in it. */
  open?: { path: string; text?: string | null } | null;
  about?: readonly Attached[];
  /** What the checker says is wrong, in the files that are open. */
  problems?: readonly Problem[];
  /** There is Astac here, or they asked for some. */
  astac?: boolean;
  /** The project has no files yet. */
  empty?: boolean;
}

export function wordsWith(words: string, project: string, mode: Mode, { open = null, about = [], problems = [], astac = false, empty = false }: Around = {}): string {
  const wrong = problems.filter((x) => x.bad).slice(0, 12);
  const lines = [
    `the project ${project}.${empty ? ' It has no files yet.' : ''}`,
    MODES[mode],
    ...(astac ? [ASTAC] : []),
    ...(open ? [`The file in front of them is \`${open.path}\`. “This” and “it” mean that file, unless they say otherwise.${open.text === '' ? ' It is empty.' : ''}`] : []),
    ...(open?.text && open.text.length <= SENT ? [`It says:\n\n${fenced(open.path, open.text)}`] : []),
    ...(wrong.length ? [`Problems showing now:\n${wrong.map((x) => `- \`${x.path}\` line ${x.line}: ${x.text}`).join('\n')}`] : []),
    ...about.filter((a) => !a.text).map((a) => `They added \`${a.path}\`.`),
    ...about.filter((a) => a.text).map((a) => `They picked lines ${a.from} to ${a.to} of \`${a.path}\`:\n\n${fenced(a.path, a.text!.slice(0, 12_000))}`),
  ];
  return `${words}${MARK}${lines.join('\n\n')}`;
}

/** What to offer to ask, from what is in front of them. Nothing once there is nothing in particular to offer. */
export function ideas(at: { open: string | null; astac: boolean; empty: boolean; problems: number; begun: boolean }): string[] {
  const file = at.open?.slice(at.open.lastIndexOf('/') + 1);
  const fix = at.problems ? [at.problems === 1 ? 'Fix the problem it found' : `Fix the ${at.problems} problems it found`] : [];
  if (at.begun) return fix;
  if (at.empty) return ['Write an agent in Astac that sums up a folder of notes', 'Help me plan what to build here'];
  if (at.open && at.astac) return [...fix, `Explain what ${file} does, step by step`, ...(fix.length ? [] : [`Write tests for ${file}`])];
  if (at.open) return [...fix, `Explain ${file}`, ...(fix.length ? [] : [`Look for mistakes in ${file}`])];
  return ['Explain how this project works', ...(at.astac ? ['Write another agent in Astac'] : ['Look for something that is broken'])];
}
