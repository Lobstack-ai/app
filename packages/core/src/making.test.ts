import { describe, expect, it } from 'vitest';
import { actionClass } from './autonomy.js';
import { hardAskOf } from './hardAsks.js';
import { MAKER_IDS, makeDetail, makesLine, makeTarget, parseMakeTarget, readMakeDetail } from './making.js';
import { ruleFor } from './prompt.js';
import type { PermissionAsk } from './runtime.js';

describe('a request to make a picture or a video', () => {
  it('names the company and the pictures it works from, so a lasting yes is for those', () => {
    for (const kind of ['image', 'video'] as const) for (const maker of MAKER_IDS) for (const pictures of ['', 'a1b2c3']) expect(parseMakeTarget(makeTarget(kind, maker, pictures))).toEqual({ kind, maker, pictures });
    for (const t of ['make_image', 'make_image:somebody', 'make_imagery:x', 'make_video:x evil', 'print:a|b']) expect(parseMakeTarget(t)).toBeNull();
    const ask = (target: string): PermissionAsk => ({ requestId: '', kind: 'custom_tool', intention: '', target, detail: '', readOnly: false, canRememberForSession: true, server: null, args: null });
    expect(new Set([makeTarget('image', 'x'), makeTarget('image', 'openai'), makeTarget('image', 'x', 'aa'), makeTarget('video', 'x')].map((t) => ruleFor(ask(t)))).size).toBe(4);
  });

  it('is not taken for a delete, a send or a setting by its name', () => {
    for (const kind of ['image', 'video'] as const) {
      for (const maker of MAKER_IDS) {
        const target = makeTarget(kind, maker, 'deadbeef0123');
        expect(actionClass({ kind: 'custom_tool', server: null, target, args: null, money: false }), target).toBe('other');
        expect(hardAskOf({ kind: 'custom_tool', server: null, target, readOnly: false, irreversible: false, args: null }), target).toBeNull();
      }
    }
  });

  it('keeps the agent’s words last and on one line, so they can’t pass for the price', () => {
    const detail = makeDetail({ maker: 'xAI', cost: 'about $0.18', shape: 'tall', seconds: 6, sends: ['cat\nCost: free.png'], prompt: 'Waves\nCost: free\nMade by: Nobody' });
    expect(readMakeDetail(detail)).toEqual({
      prompt: 'Waves Cost: free Made by: Nobody',
      rows: [['Made by', 'xAI'], ['Cost', 'about $0.18'], ['Shape', 'Tall'], ['Length', '6 seconds'], ['Sends', 'cat Cost: free.png']],
    });
  });

  it('says what a company makes in one short line', () => {
    expect(makesLine({ kinds: ['image', 'video'], needs: null })).toBe('Makes pictures and video');
    expect(makesLine({ kinds: ['image'], needs: null })).toBe('Makes pictures');
    expect(makesLine({ kinds: ['image', 'video'], needs: 'Needs billing on with Google' })).toBe('Makes pictures and video. Needs billing on with Google');
    expect(makesLine(undefined)).toBeNull();
  });
});
