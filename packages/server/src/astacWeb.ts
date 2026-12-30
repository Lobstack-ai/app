/**
 * `web.send!`: a program posts something to one of its own websites.
 *
 * Only a program is given this, never an agent a model runs. The language has
 * already checked that the address is on the program's `sites` line, and it
 * always asks: the website keeps what it is sent. The answer isn't passed on,
 * only whether the website took it.
 */

import { postText } from '@harness/browser/web';
import type { LocalToolSpec } from '@harness/core';

const str = (v: unknown, k: string): string => {
  const x = v && typeof v === 'object' ? (v as Record<string, unknown>)[k] : undefined;
  return typeof x === 'string' ? x : '';
};

const isJson = (text: string): boolean => {
  try {
    const v: unknown = JSON.parse(text);
    return typeof v === 'object' && v !== null;
  } catch {
    return false;
  }
};

export function buildWebSendTool(post: typeof postText = postText): LocalToolSpec {
  return {
    name: 'send_to_website',
    kind: 'write',
    irreversible: true,
    readOnly: false,
    description: 'Send text to a web address.',
    parameters: { type: 'object', properties: { address: { type: 'string' }, text: { type: 'string', maxLength: 200_000 } }, required: ['address', 'text'] },
    targetFor: (args) => str(args, 'address'),
    intentionFor: (args) => `Send something to ${str(args, 'address')}`,
    detailFor: (args) => `To: ${str(args, 'address')}\n\n${str(args, 'text')}`,
    handler: async (args) => {
      const text = str(args, 'text');
      const r = await post(str(args, 'address'), text, isJson(text) ? 'application/json' : 'text/plain; charset=utf-8');
      if (r.status < 200 || r.status >= 300) throw new Error(`The website didn’t take it (${r.status}). ${r.text.replace(/\s+/g, ' ').slice(0, 200)}`.trim());
      return { sent: true };
    },
  };
}
