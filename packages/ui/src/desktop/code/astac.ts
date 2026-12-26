import type { AstacAgentWords } from '@harness/core';
import type { Monaco } from './monaco.js';

/**
 * What the editor knows about Astac: its colors, what to suggest, what a word
 * means, and where a file can do something that can't be undone. The checker
 * itself is the language's own, in the service.
 */

type Action = [signature: string, about: string];
/** Everything an agent can use, and what each does. `!` can't be undone, so it runs only after a yes. */
export const CAN: Record<string, { about: string; does: Record<string, Action> }> = {
  files: {
    about: 'Files in the folder this agent was given. Nothing outside it',
    does: {
      list: ['list(folder: Text) -> List[Text]', 'Names of the files in a folder'],
      read: ['read(path: Text) -> Text', 'What a file says'],
      exists: ['exists(path: Text) -> Bool', 'Whether a file is there'],
      save: ['save(path: Text, text: Text)', 'Makes a new file. Never replaces one, so it doesn’t need a yes'],
      'write!': ['write!(path: Text, text: Text)', 'Replaces a file. Can’t be undone, so it runs only after a yes'],
      'delete!': ['delete!(path: Text)', 'Deletes a file. Can’t be undone, so it runs only after a yes'],
    },
  },
  mail: {
    about: 'Your mail',
    does: {
      inbox: ['inbox() -> List[Email]', 'Emails in the inbox. Each has from, subject and body'],
      'send!': ['send!(to: Text, subject: Text, body: Text)', 'Sends an email as you. Can’t be undone, so it runs only after a yes'],
    },
  },
  pay: { about: 'Money', does: { 'send!': ['send!(to: Text, amount: Money, note: Text)', 'Sends money. Can’t be undone, so it runs only after a yes. Also capped by the agent’s spending limit'] } },
  web: {
    about: 'The websites on its sites line, over https. No others',
    does: {
      read: ['read(address: Text) -> Text', 'What a page says. Add else to say what to do if it doesn’t answer'],
      'send!': ['send!(address: Text, text: Text)', 'Fills in a form or posts something. Can’t be undone, so it runs only after a yes'],
    },
  },
  calendar: {
    about: 'Your calendar',
    does: {
      events: ['events(day: Text) -> List[Event]', 'What’s on that day. Each has title, day and time'],
      add: ['add(title: Text, day: Text, time: Text)', 'Puts something on your own calendar'],
      'invite!': ['invite!(who: Text, title: Text, day: Text, time: Text)', 'Sends someone an invitation. Can’t be undone, so it runs only after a yes'],
      'remove!': ['remove!(title: Text, day: Text)', 'Takes something off. Can’t be undone, so it runs only after a yes'],
    },
  },
  code: {
    about: 'Runs code in a sandbox: this project’s folder, and no network',
    does: {
      run: ['run(command: Text) -> Outcome', 'Runs a command. Gives back ok and text'],
      'push!': ['push!(message: Text)', 'Pushes your changes. Can’t be undone, so it runs only after a yes'],
    },
  },
  model: { about: 'The model picked on the agent’s page', does: { answer: ['answer(question: Text, about: Text) -> Text', 'Asks the model something. The receipt shows which one and what it cost'] } },
  clock: { about: 'The date and time', does: { today: ['today() -> Text', 'Today’s date, like 2026-12-24'], time: ['time() -> Text', 'The time now, like 09:30'] } },
};
/** As a receipt names them. */
export const PERMANENT: ReadonlySet<string> = new Set(Object.entries(CAN).flatMap(([c, x]) => Object.keys(x.does).filter((k) => k.endsWith('!')).map((k) => `${c}.${k.slice(0, -1)}`)));

const WORDS: Record<string, string> = {
  agent: 'A named program with a uses line and a main function',
  uses: 'The only things this agent can ever touch. People see this line before they install it',
  limit: 'A cap the runtime enforces, even after a yes',
  sites: 'The only websites this agent can open. People see this line too',
  runs: 'When LobstackOS starts it, in plain words, like "every weekday at 8:00"',
  else: 'What to do instead: after an if, after a no, or when something outside doesn’t answer',
  ask: 'Stops and asks a person. The block runs only if they say yes',
  fn: 'A function. The last line is what it gives back',
  let: 'A name that can’t change',
  var: 'A name that can change',
  type: 'A record with named fields',
  for: 'Do something for each item',
  if: 'Do something only when a condition holds',
  print: 'Show a line in the output',
  parse_money: 'Turn text like "$240.00" into Money',
};
const METHODS = ['len', 'is_empty', 'contains', 'push', 'sum', 'join', 'starts_with', 'ends_with', 'upper', 'lower', 'trim', 'lines', 'split'];
const KEYWORDS = ['sites', 'runs', 'agent', 'team', 'builds', 'with', 'enum', 'match', 'import', 'test', 'expect', 'stop', 'break', 'continue', 'uses', 'limit', 'spend', 'per', 'run', 'fn', 'let', 'var', 'for', 'in', 'if', 'else', 'while', 'return', 'ask', 'type', 'and', 'or', 'not', 'true', 'false'];
const CAPS = Object.keys(CAN).join('|');

/* ---------------------------- reading a file ---------------------------- */

export interface Seen {
  outline: Array<{ kind: 'agent' | 'type' | 'fn'; name: string; line: number; deep: boolean }>;
  calls: Array<{ does: string; line: number }>;
}
export function scan(text: string): Seen {
  const out: Seen = { outline: [], calls: [] };
  text.split('\n').forEach((whole, i) => {
    const l = whole.replace(/\/\/.*$/, '');
    for (const m of l.matchAll(new RegExp(`\\b(${CAPS})\\.(\\w+!?)\\s*\\(`, 'g'))) out.calls.push({ does: `${m[1]}.${m[2]}`, line: i + 1 });
    const d = /^(\s*)(agent|type|fn)\s+([A-Za-z_]\w*!?)/.exec(l);
    if (d) out.outline.push({ kind: d[2] as 'fn', name: d[3]!, line: i + 1, deep: d[1]!.length > 0 });
  });
  return out;
}
export function askLines(text: string): Array<{ line: number }> {
  return text.split('\n').flatMap((l, i) => (/\bask\s+"/.test(l.replace(/\/\/.*$/, '')) ? [{ line: i + 1 }] : []));
}

/** What a new file starts as, with a name nobody in the project has. */
export const starter = (name: string): string => `agent ${name} {\n  uses files\n\n  fn main() {\n    for f in files.list("invoices") {\n      print("Found {f}")\n    }\n  }\n}\n`;
export const usesOf = (a: AstacAgentWords): string => a.uses.join(', ') || 'nothing';

/* ---------------------------- the editor ---------------------------- */

let taught = false;
export function teachAstac(monaco: Monaco): void {
  if (taught) return;
  taught = true;
  const { languages: L } = monaco;
  L.register({ id: 'astac', extensions: ['.astc', '.astac'], aliases: ['Astac'] });
  L.setLanguageConfiguration('astac', {
    comments: { lineComment: '//' },
    brackets: [['{', '}'], ['(', ')'], ['[', ']']],
    autoClosingPairs: [{ open: '{', close: '}' }, { open: '(', close: ')' }, { open: '[', close: ']' }, { open: '"', close: '"', notIn: ['string'] }],
    surroundingPairs: [{ open: '{', close: '}' }, { open: '(', close: ')' }, { open: '"', close: '"' }],
    indentationRules: { increaseIndentPattern: /\{\s*$/, decreaseIndentPattern: /^\s*\}/ },
    wordPattern: /[A-Za-z_]\w*!?/,
  });
  L.setMonarchTokensProvider('astac', {
    keywords: KEYWORDS,
    tokenizer: {
      root: [
        [/\/\/.*$/, 'comment'],
        [/"/, 'string', '@text'],
        [/\$[\d,]+(?:\.\d+)?/, 'money'],
        [/\d[\d_]*(?:\.\d+)?/, 'number'],
        [/[a-z_]\w*!/, 'permanent'],
        [/[A-Z]\w*/, 'type'],
        [/[a-z_]\w*/, { cases: { '@keywords': 'keyword', '@default': 'identifier' } }],
      ],
      text: [
        [/[^\\"{]+/, 'string'],
        [/\\./, 'string'],
        [/\{[^}"]*\}/, 'inside'],
        [/\{/, 'string'],
        [/"/, 'string', '@pop'],
      ],
    },
  });

  const K = L.CompletionItemKind;
  L.registerCompletionItemProvider('astac', {
    triggerCharacters: ['.'],
    provideCompletionItems(model, at) {
      const before = model.getLineContent(at.lineNumber).slice(0, at.column - 1);
      const none = { suggestions: [] };
      if ((before.replace(/\\"/g, '').match(/"/g) ?? []).length % 2 || /\/\//.test(before)) return none;
      const range = (typed: string): { startLineNumber: number; endLineNumber: number; startColumn: number; endColumn: number } => ({ startLineNumber: at.lineNumber, endLineNumber: at.lineNumber, startColumn: at.column - typed.length, endColumn: at.column });
      const cap = new RegExp(`\\b(${CAPS})\\.(\\w*!?)$`).exec(before);
      if (cap) {
        return { suggestions: Object.entries(CAN[cap[1]!]!.does).map(([name, [sig, about]]) => ({ label: { label: name, description: `${cap[1]}.${sig}` }, kind: name.endsWith('!') ? K.Event : K.Method, insertText: `${name}(`, documentation: about, range: range(cap[2]!) })) };
      }
      const method = /[\w)\]]\.(\w*)$/.exec(before);
      if (method) return { suggestions: METHODS.map((name) => ({ label: { label: name, description: 'Built in' }, kind: K.Method, insertText: `${name}(`, range: range(method[1]!) })) };
      const word = /(?:^|[^\w.])([a-z_]\w*)$/.exec(before)?.[1];
      if (!word || word.length < 2) return none;
      const mine = new Set<string>();
      for (const m of model.getValue().matchAll(/\b(?:let|var|fn|for)\s+([a-z_]\w*)|[(,]\s*([a-z_]\w*)\s*:/g)) mine.add((m[1] ?? m[2])!);
      mine.delete(word);
      return {
        suggestions: [
          ...Object.entries(CAN).map(([name, x]) => ({ label: { label: name, description: x.about }, kind: K.Module, insertText: `${name}.`, range: range(word), command: { id: 'editor.action.triggerSuggest', title: '' } })),
          ...Object.entries(WORDS).map(([name, about]) => ({ label: { label: name, description: about }, kind: K.Keyword, insertText: name === 'print' || name === 'parse_money' ? `${name}(` : name, range: range(word) })),
          ...[...mine].filter((n) => !CAN[n] && !WORDS[n]).map((name) => ({ label: { label: name, description: 'In this file' }, kind: K.Variable, insertText: name, range: range(word) })),
        ],
      };
    },
  });
  L.registerHoverProvider('astac', {
    provideHover(model, at) {
      const line = model.getLineContent(at.lineNumber);
      for (const m of line.matchAll(/[A-Za-z_]\w*(?:\.\w+)?!?/g)) {
        const from = m.index + 1;
        if (at.column < from || at.column > from + m[0].length) continue;
        const [cap = '', act] = m[0].split('.');
        const first = at.column <= from + cap.length;
        const a = act && !first ? CAN[cap]?.does[act] : undefined;
        const [sig, about] = a ? [`${cap}.${a[0]}`, a[1]] : [cap, CAN[cap]?.about ?? WORDS[cap]];
        if (!about) return null;
        return { range: { startLineNumber: at.lineNumber, endLineNumber: at.lineNumber, startColumn: from, endColumn: from + (a ? m[0].length : cap.length) }, contents: [{ value: `\`${sig}\`` }, { value: about }] };
      }
      return null;
    },
  });
  L.registerDocumentSymbolProvider('astac', {
    provideDocumentSymbols: (model) =>
      scan(model.getValue()).outline.map((o) => {
        const range = { startLineNumber: o.line, endLineNumber: o.line, startColumn: 1, endColumn: model.getLineMaxColumn(o.line) };
        return { name: o.name, detail: o.kind, kind: o.kind === 'fn' ? L.SymbolKind.Function : o.kind === 'type' ? L.SymbolKind.Struct : L.SymbolKind.Class, tags: [], range, selectionRange: range };
      }),
  });
}
