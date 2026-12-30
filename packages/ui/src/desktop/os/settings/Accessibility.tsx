import { useEffect, useState } from 'react';
import type { EaseState, MemoryItem } from '@harness/core';
import { useActions, useAppState } from '../../../state/app.js';
import { runMenuCommand } from '../../../lib/menuCommands.js';
import { openSystemSettings } from '../../machine.js';
import { G, p } from '../../p.js';
import { Btn } from '../../parts.js';
import { cursorPrefs, easePrefs, type Filter } from '../../prefs.js';
import { goSettings } from '../../shell/goSettings.js';
import { flashNow, magnify, sayAloud } from '../../shell/Ease.js';
import type { Glyph } from '../../glyphs.js';
import { Scard, Slider, Srow, Trow, useAsk, useDo } from './rows.js';

/** Accessibility: Vision, Hearing, Motor, Thinking and Focus, and Agents. What LobstackOS does itself works at once; what the computer does is changed there. */

const HAND = 'M8 13V5a2 2 0 0 1 4 0v6M12 11V4a2 2 0 0 1 4 0v7M16 11V6a2 2 0 0 1 4 0v8a7 7 0 0 1-7 7h-1a7 7 0 0 1-6-3l-3-5a2 2 0 0 1 3-2l2 2';
const BULB = 'M12 3a6 6 0 0 0-4 10.5V17h8v-3.5A6 6 0 0 0 12 3zM9 21h6';
const STAR = 'M12 3l2.5 5 5.5.8-4 3.9.9 5.5L12 15.6 7.1 18.2l.9-5.5-4-3.9 5.5-.8z';
type Tab = 'Vision' | 'Hearing' | 'Motor' | 'Thinking and Focus' | 'Agents';
const TABS: ReadonlyArray<readonly [Tab, { i?: Glyph; d?: string }]> = [
  ['Vision', { i: 'eye' }],
  ['Hearing', { i: 'speaker' }],
  ['Motor', { d: HAND }],
  ['Thinking and Focus', { d: BULB }],
  ['Agents', { d: STAR }],
];
const TEXT = ['Default', 'Large, 110%', 'Larger, 125%', 'Largest, 150%'];
const FILTERS: ReadonlyArray<readonly [Filter, string]> = [
  ['none', 'Off'],
  ['gray', 'Grayscale'],
  ['prot', 'Red-Weak'],
  ['deut', 'Green-Weak'],
  ['trit', 'Blue-Weak'],
  ['invert', 'Invert'],
];
/** The note that asks agents for plainer words, kept with the person's others. */
export const PLAIN = 'Write to me in short sentences, and explain any word I might not know.';

const H3 = ({ children }: { children: string }): JSX.Element => <div className={p('h3')}>{children}</div>;
function Choice<T extends string | number>({ value, options, onPick, label }: { value: T; options: ReadonlyArray<readonly [T, string]>; onPick: (v: T) => void; label: string }): JSX.Element {
  return (
    <div className={p('cz-seg ax-seg')} role="radiogroup" aria-label={label}>
      {options.map(([v, name]) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} className={p(value === v && 'on')} onClick={() => onPick(v)}>
          {name}
        </button>
      ))}
    </div>
  );
}

export function Accessibility(): JSX.Element {
  const [tab, setTab] = useState<Tab>('Vision');
  const ease = useAsk('machine.ease', {});
  const Body = { Vision, Hearing, Motor, 'Thinking and Focus': Calm, Agents }[tab];
  return (
    <>
      <p className={p('muted ax-lead')}>
        Shortcut: press <span className={p('key')}>Ctrl</span> <span className={p('key')}>Alt</span> <span className={p('key')}>A</span> anywhere, even on the lock screen
      </p>
      <div
        className={p('ax-tabs')}
        role="tablist"
        aria-label="Accessibility"
        onKeyDown={(e) => {
          const way = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
          if (!way) return;
          e.preventDefault();
          const i = (TABS.findIndex(([t]) => t === tab) + way + TABS.length) % TABS.length;
          setTab(TABS[i]![0]);
          (e.currentTarget.children[i] as HTMLElement).focus();
        }}
      >
        {TABS.map(([name, icon]) => (
          <button key={name} type="button" role="tab" aria-selected={tab === name} tabIndex={tab === name ? 0 : -1} className={p(tab === name && 'on')} onClick={() => setTab(name)}>
            <G {...icon} s={16} />
            <span>{name}</span>
          </button>
        ))}
      </div>
      <div className={p('ax-body')} role="tabpanel" aria-label={tab}>
        <Body ease={ease.got} put={ease.put} />
      </div>
    </>
  );
}
interface Its {
  ease: EaseState | null;
  put: (e: EaseState) => void;
}

function Vision(): JSX.Element {
  const actions = useActions();
  const ease = easePrefs.use();
  return (
    <>
      <div className={p('ax-prev')} aria-hidden="true">
        <div className={p('ax-pc')}>
          <b>Ledger</b>
          <small>Wants to pay Oakline Fencing</small>
          <p>$2,340.00 for quote 2291, from the business account</p>
          <div>
            <span className={p('ax-ap')}>Approve</span>
            <span className={p('ax-dc')}>Decline</span>
          </div>
        </div>
        <small className={p('muted')}>Preview</small>
      </div>
      <H3>Text and Pointer</H3>
      <Scard>
        <Srow
          note={TEXT[ease.text]}
          end={
            <div className={p('ax-ts')}>
              <small>A</small>
              <Slider label="Text size" words={TEXT[ease.text] ?? ''} value={ease.text} max={3} step={1} onChange={(text) => easePrefs.set({ text })} />
              <b>A</b>
            </div>
          }
        >
          Text size
        </Srow>
        <Trow name="Bold text" note="Every word on screen gets a little heavier" on={ease.bold} onChange={(bold) => easePrefs.set({ bold })} />
        <Srow
          end={
            <Choice
              label="Pointer size"
              value={ease.pointer}
              options={[
                [0, 'Normal'],
                [1, 'Large'],
                [2, 'Extra Large'],
              ]}
              onPick={(pointer) => easePrefs.set({ pointer })}
            />
          }
        >
          Pointer size
        </Srow>
        <Trow name="Strong focus outline" note="A thick ring shows where the keyboard is" on={ease.focus} onChange={(focus) => easePrefs.set({ focus })} />
      </Scard>
      <H3>Color</H3>
      <Scard>
        <Srow note="Approve and errors always carry a word, so color is never the only sign" end={<Choice label="Color filter" value={ease.filter} options={FILTERS} onPick={(filter) => easePrefs.set({ filter })} />}>
          Color filter
        </Srow>
        <Trow name="Increase contrast" note="Solid edges, brighter text" on={ease.contrast} onChange={(contrast) => easePrefs.set({ contrast })} />
      </Scard>
      <H3>Magnifier</H3>
      <Srow
        note="The screen follows your pointer. Ctrl Alt + and Ctrl Alt −, or hold both and scroll"
        end={
          <div className={p('ax-ts')}>
            <Btn kind="icon" aria-label="Smaller" onClick={() => magnify(-1)}>
              <G d="M6 12h12" s={14} />
            </Btn>
            <span className={p('num')} style={{ minWidth: 44, textAlign: 'center' }}>
              {Math.round(ease.zoom * 100)}%
            </span>
            <Btn kind="icon" aria-label="Bigger" onClick={() => magnify(1)}>
              <G i="plus" s={14} />
            </Btn>
          </div>
        }
      >
        Make everything bigger
      </Srow>
      <H3>Screen Reader</H3>
      <Scard>
        <Srow note="Your computer’s own. It reads every button here, and approval cards in full: who, what, how much and where" end={<Btn onClick={() => void openSystemSettings(actions, 'reader')}>Turn On</Btn>}>
          Screen reader
        </Srow>
        <Trow name="Show what the screen reader says" note="Captions at the bottom of the screen, for what LobstackOS tells it" on={ease.reader} onChange={(reader) => easePrefs.set({ reader })} />
      </Scard>
    </>
  );
}

function Hearing({ ease: its, put }: Its): JSX.Element {
  const actions = useActions();
  const run = useDo();
  const ease = easePrefs.use();
  return (
    <>
      <H3>Captions</H3>
      <Scard>
        <Trow name="Live Captions" note="Words on screen for what LobstackOS says out loud. Made on this computer, never sent anywhere" on={ease.captions} onChange={(captions) => easePrefs.set({ captions })} />
        <Srow note="Your computer’s own captions hear everything it plays" end={<Btn onClick={() => void openSystemSettings(actions, 'captions')}>Open Settings</Btn>}>
          Videos and calls
        </Srow>
      </Scard>
      <H3>Alerts</H3>
      <Scard>
        <Trow
          name="Flash the screen for alerts"
          note="Approvals flash the screen as well as making a sound"
          on={ease.flash}
          onChange={(flash) => {
            easePrefs.set({ flash });
            if (flash) flashNow();
          }}
        />
        <Srow end={<Btn onClick={flashNow}>Flash Now</Btn>}>Try it</Srow>
      </Scard>
      <H3>Audio</H3>
      <Scard>
        <Trow
          name="Mono audio"
          note="Both ears hear everything"
          on={its?.mono === true}
          onChange={(mono) => {
            if (its?.mono === null || !its) return void openSystemSettings(actions, 'sound');
            void run('machine.setEase', { mono }, 'sound').then((e) => e && put(e));
          }}
        />
        <Srow
          end={
            its && its.balance !== null ? (
              <div className={p('ax-ts')}>
                <small>L</small>
                <Slider label="Balance" value={its.balance} onDone={(balance) => void run('machine.setEase', { balance }, 'sound').then((e) => e && put(e))} />
                <small>R</small>
              </div>
            ) : (
              <Btn onClick={() => void openSystemSettings(actions, 'sound')}>Open Settings</Btn>
            )
          }
        >
          Balance
        </Srow>
        <Srow end={<span className={p('muted sm')}>A soft two-note chime, different from every other sound</span>}>Approval sound</Srow>
      </Scard>
    </>
  );
}

function Motor({ ease: its, put }: Its): JSX.Element {
  const actions = useActions();
  const run = useDo();
  const ease = easePrefs.use();
  const system = (key: 'sticky' | 'slow') => (on: boolean): void => {
    if (!its || its[key] === null) return void openSystemSettings(actions, 'reader');
    void run('machine.setEase', { [key]: on }, 'reader').then((e) => e && put(e));
  };
  return (
    <>
      <H3>Keyboard</H3>
      <Scard>
        <Trow name="Sticky keys" note="Press Ctrl, Shift or Alt one at a time instead of together" on={its?.sticky === true} onChange={system('sticky')} />
        <Trow name="Slow keys" note="A key counts only after you hold it for a moment" on={its?.slow === true} onChange={system('slow')} />
        <Srow note="Everything works from the keyboard. Tab moves, Enter opens, Escape closes" end={<Btn onClick={() => void runMenuCommand('help.shortcuts', { actions })}>Show</Btn>}>
          Keyboard shortcuts
        </Srow>
      </Scard>
      <H3>Pointer</H3>
      <Scard>
        <Trow name="Bigger buttons" note="Every button and row grows to at least 44 points" on={ease.targets} onChange={(targets) => easePrefs.set({ targets })} />
        <Trow name="Dwell click" note="Rest the pointer on something for a second to click it. Never Approve" on={ease.dwell} onChange={(dwell) => easePrefs.set({ dwell })} />
      </Scard>
      <H3>Voice</H3>
      <Scard>
        <Trow
          name="Voice control"
          note="Your computer’s own can press any button here. Say “Show numbers”, then a number"
          on={false}
          onChange={() => {
            actions.store.toast('info', 'Turn it on in your computer’s own settings. It works in LobstackOS too');
            void openSystemSettings(actions, 'voice');
          }}
        />
      </Scard>
      <H3>Approvals</H3>
      <Scard>
        <Trow name="Hold to approve" note="Approve needs a one-second press, so a slip of the hand can’t pay anyone" on={ease.hold} onChange={(hold) => easePrefs.set({ hold })} />
      </Scard>
    </>
  );
}

function Calm(): JSX.Element {
  const actions = useActions();
  const state = useAppState();
  const ease = easePrefs.use();
  const [plain, setPlain] = useState<MemoryItem | null>(null);
  useEffect(() => {
    void actions.phone('phone.status', {});
    void actions.ask('memory.list', { scope: 'user' }).then((r) => setPlain(r?.items.find((i) => i.text.includes(PLAIN) && !i.forgottenAt) ?? null));
  }, [actions]);
  const simpler = async (on: boolean): Promise<void> => {
    if (on) setPlain(await actions.ask('memory.create', { scope: 'user', text: PLAIN, kind: 'taste', pinned: true }));
    else if (plain && (await actions.ask('memory.forget', { id: plain.id }))) setPlain(null);
  };
  const first = state.pendingApprovals[0];
  const read = (): void => {
    const who = state.bots.find((b) => b.id === first?.botId)?.name ?? 'An agent';
    sayAloud(first ? `${who} asks: ${first.intention}` : 'Nothing is waiting for you');
  };
  return (
    <>
      <H3>Calm</H3>
      <Scard>
        <Trow name="Reduce motion" note="Windows fade instead of moving" on={ease.still} onChange={(still) => easePrefs.set({ still })} />
        <Trow name="Fewer interruptions" note="Only approvals and problems show. Everything else waits in Notifications" on={ease.calm} onChange={(calm) => easePrefs.set({ calm })} />
      </Scard>
      <H3>Words</H3>
      <Scard>
        <Trow name="Simpler words" note="Agents write short sentences and explain any word you might not know" on={plain !== null} onChange={(on) => void simpler(on)} />
        <Trow name="Read approvals aloud" note="Each new approval is read out once: the agent, what it wants and how much" on={ease.aloud} onChange={(aloud) => easePrefs.set({ aloud })} />
        <Srow end={<Btn onClick={read}>Read the First Approval</Btn>}>Try it</Srow>
        <Srow note="A dozen to pick from, and how fast it talks" end={<Btn onClick={() => goSettings(actions, 'voice')}>Choose</Btn>}>
          Lobstack’s voice
        </Srow>
      </Scard>
      <H3>Time</H3>
      <Scard>
        <Trow
          name="No time limits"
          note="Approvals here never time out. On your phone, they wait as long as the job runs"
          on={state.phone ? state.phone.window === 'run' : true}
          onChange={(on) => void actions.phone('phone.setWindow', { window: on ? 'run' : '1h' })}
        />
      </Scard>
    </>
  );
}

function Agents(): JSX.Element {
  const actions = useActions();
  const ease = easePrefs.use();
  const { show } = cursorPrefs.use();
  return (
    <>
      <H3>Seeing Agents Work</H3>
      <Scard>
        <Trow name="High-contrast agent cursors" note="Thick outline and a name tag that never fades" on={ease.cursors} onChange={(cursors) => easePrefs.set({ cursors })} />
        <Srow note="Change this in Theme and Wallpaper" end={<span className={p('muted sm')}>{{ away: 'When you’re away', always: 'Always', never: 'Never' }[show]}</span>}>
          When agent cursors show
        </Srow>
        <Trow name="Agents say what they’re doing" note="The screen reader hears each step, like “Ledger opened Invoices”" on={ease.steps} onChange={(steps) => easePrefs.set({ steps })} />
        <Trow name="Agents keep out of your windows" note="An agent never moves or types in the window you’re using" on onChange={() => actions.store.toast('info', 'That is always on. An agent has windows of its own, and asks before it uses an app here')} />
      </Scard>
    </>
  );
}
