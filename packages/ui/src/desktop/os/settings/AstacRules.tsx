import { useCallback, useEffect, useState } from 'react';
import type { AstacRule, AstacRuleDraft, AstacRulesView } from '@harness/core';
import { useActions } from '../../../state/app.js';
import { useWantedRule, wantRule } from '../../../lib/workspaceRule.js';
import { Dialog } from '../../dialog.js';
import { p } from '../../p.js';
import { Btn } from '../../parts.js';
import { dayAndTime, errorText, Quiet, Scard, Sh3, useAsk } from './rows.js';

/**
 * Rules for Every Agent: what each one here is held to, whatever it runs on.
 *
 * What a rule does is said from its code, by the language, never by whoever
 * wrote it. So the words here can be believed even when a model wrote the rule.
 */

const up = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const some = (names: readonly string[], most = 3): string =>
  names.length <= 1 ? (names[0] ?? '') : names.length <= most + 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : `${names.slice(0, most).join(', ')} and ${names.length - most} more`;
const does = (r: AstacRule): string => {
  const [stops, asks] = [r.lines.some((l) => l.refuse), r.lines.some((l) => !l.refuse)];
  return stops && asks ? 'Stops or Asks' : stops ? 'Stops' : 'Asks First';
};
const often = (r: AstacRule): string => (r.stopped ? `Stopped ${r.stopped} this month` : r.lines.some((l) => l.refuse) ? 'Nothing stopped this month' : r.over.length ? `Over ${some(r.over)}` : 'No agent does this yet');

export function AstacRules(): JSX.Element {
  const actions = useActions();
  const { got, problem, put } = useAsk('astacRules.get', {});
  const [open, setOpen] = useState<AstacRule | 'new' | null>(null);
  /* "See the Rule", from a conversation. One that is gone by now leaves the list on screen. */
  const wanted = useWantedRule();
  useEffect(() => {
    if (wanted === null || !got) return;
    const r = got.rules.find((x) => x.name === wanted);
    if (r) setOpen(r);
    wantRule(null);
  }, [wanted, got]);
  const askFirst = async (): Promise<void> => {
    const now = await actions.ask('astacRules.set', { code: COMMANDS_RULE });
    if (!now) return;
    put(now);
    actions.store.toast('info', 'Every command asks you first now', { label: 'Undo', run: () => void actions.ask('astacRules.remove', { name: COMMANDS }).then((v) => v && put(v)) });
  };
  const remove = async (r: AstacRule): Promise<void> => {
    const left = await actions.ask('astacRules.remove', { name: r.name });
    if (!left) return;
    put(left);
    setOpen(null);
    actions.store.toast('info', 'Rule deleted', { label: 'Undo', run: () => void actions.ask('astacRules.set', { code: r.code }).then((v) => v && put(v)) });
  };
  // Somebody else's computer: its rules are its owner's.
  if (problem && !got) return <></>;
  return (
    <>
      <Sh3
        action={
          got && !got.problem ? (
            <Btn kind="sm" style={{ marginLeft: 'auto' }} onClick={() => setOpen('new')}>
              New Rule
            </Btn>
          ) : null
        }
      >
        Rules for Every Agent
      </Sh3>
      <RuleList view={got} onOpen={setOpen} onClear={() => void actions.ask('astacRules.remove', { name: null }).then((v) => v && put(v))} />
      {got && !got.problem ? <p className={p('muted sm')}>{holding(got)}</p> : null}
      {got ? <Unseen view={got} onAsk={() => void askFirst()} /> : null}
      {open ? <AstacRuleSheet key={open === 'new' ? '' : open.name} had={open === 'new' ? null : open} onSaved={(v) => (put(v), setOpen(null))} onDelete={(r) => void remove(r)} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

const holding = (v: AstacRulesView): string =>
  `A rule can only make things stricter. ${v.holds.length === 0 ? 'You have no agents yet, and these will hold the ones you add' : v.holds.length === 1 ? `These hold ${v.holds[0]!}, and any agent you add` : `These hold all ${v.holds.length} of your agents, whatever they run on`}`;

const COMMANDS = 'Ask me before any command runs';
export const COMMANDS_RULE = `rule "${COMMANDS}" {\n  on code.run\n  ask always\n}`;
/** Every command already asks or is stopped. */
const holdsCommands = (r: AstacRule): boolean => /^\s*on code(\.run)?\b/m.test(r.code) && r.lines.some((l) => l.words === 'always');

/** What a rule can't do, said where the rules are, with the one that covers it. */
export function Unseen({ view, onAsk }: { view: AstacRulesView; onAsk: () => void }): JSX.Element | null {
  const who = [...new Set(view.rules.flatMap((r) => r.unseen))];
  if (who.length === 0 || view.rules.some(holdsCommands)) return null;
  return (
    <Scard>
      <div className={p('crow')}>
        <span className={p('two grow')}>
          <span>A rule can’t see inside a command</span>
          <small className={p('muted')}>{some(who)} can run commands, and a command could send an email without an email rule knowing</small>
        </span>
        <Btn onClick={onAsk}>Ask Me Before Commands</Btn>
      </div>
    </Scard>
  );
}

export function RuleList({ view, onOpen, onClear }: { view: AstacRulesView | null; onOpen: (r: AstacRule) => void; onClear: () => void }): JSX.Element {
  return (
    <Scard>
      {view?.problem ? (
        <div className={p('crow')}>
          <span className={p('two grow')}>
            <span>These rules can’t be read, so your agents can’t do much until they’re fixed</span>
            <small className={p('muted')}>{view.problem}</small>
          </span>
          <Btn onClick={onClear}>Delete Them All</Btn>
        </div>
      ) : view && view.rules.length === 0 ? (
        <Quiet>No rules yet. One could be “Nobody emails outside the company after 6 pm”</Quiet>
      ) : null}
      {view?.rules.map((r) => (
        <button key={r.name} type="button" className={p('crow')} onClick={() => onOpen(r)}>
          <span className={p('two grow')}>
            <span>{r.name}</span>
            <small className={p('muted')}>
              {up(r.about)} · {often(r)}
            </small>
          </span>
          <small className={p('muted')}>{does(r)}</small>
        </button>
      ))}
    </Scard>
  );
}

export function AstacRuleSheet({ had, start = null, onSaved, onDelete, onClose }: { had: AstacRule | null; /** For tests: a draft that is already here. */ start?: AstacRuleDraft | null; onSaved: (v: AstacRulesView) => void; onDelete: (r: AstacRule) => void; onClose: () => void }): JSX.Element {
  const actions = useActions();
  const instead = had ? { instead: had.name } : {};
  const [say, setSay] = useState(had?.name ?? '');
  const [code, setCode] = useState<string | null>(null);
  const [draft, setDraft] = useState<AstacRuleDraft | null>(start);
  const [busy, setBusy] = useState<'write' | 'look' | 'save' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  /* A rule there already opens with what it does and what it would have done. */
  const { got: now } = useAsk('astacRules.look', { code: had?.code ?? '', ...instead });
  const shown = draft ?? (had && say === had.name && code === null ? now : null);
  const same = had !== null && draft === null && say === had.name && code === null;

  const run = useCallback(
    async (what: 'write' | 'look' | 'save', go: () => Promise<void>): Promise<void> => {
      setBusy(what);
      setProblem(null);
      try {
        await go();
      } catch (err) {
        setProblem(errorText(err));
      }
      setBusy(null);
    },
    [],
  );
  /* What was typed as code is read as it is. A sentence goes to a model. */
  const read = (): void =>
    void (code !== null
      ? run('look', async () => setDraft(await actions.transport.request('astacRules.look', { code, ...instead })))
      : run('write', async () => setDraft(await actions.transport.request('astacRules.write', { say, ...instead }))));
  const save = (): void => {
    if (!shown?.ok) return;
    void run('save', async () => onSaved(await actions.transport.request('astacRules.set', { code: shown.rule.code, ...instead })));
  };
  const change = (words: string): void => {
    setSay(words);
    setDraft(null);
    setCode(null);
    setProblem(null);
  };
  const codeNow = code ?? (shown?.ok ? shown.rule.code : (shown?.code ?? null));
  return (
    <Dialog
      title={had ? 'Edit Rule' : 'New Rule'}
      sub="It holds every agent you have, and can only make them stricter"
      onClose={onClose}
      foot={
        <>
          {had ? (
            <Btn kind="ghost" disabled={busy !== null} onClick={() => onDelete(had)}>
              Delete Rule
            </Btn>
          ) : null}
          <span className={p('grow')} />
          <Btn onClick={onClose}>{same ? 'Done' : 'Cancel'}</Btn>
          {same ? null : shown?.ok ? (
            <Btn kind="white" disabled={busy !== null} onClick={save}>
              {had ? 'Save' : 'Turn It On'}
            </Btn>
          ) : (
            <Btn kind="white" disabled={busy !== null || !(code ?? say).trim()} onClick={read}>
              {busy === 'write' ? 'Writing It…' : busy === 'look' ? 'Reading It…' : 'See What It Does'}
            </Btn>
          )}
        </>
      }
    >
      <div className="os-rule">
        <label>
          <b>Say it in your own words</b>
          <textarea
            rows={2}
            maxLength={500}
            value={say}
            disabled={busy !== null}
            placeholder="Nobody emails outside the company after 6 pm"
            onChange={(e) => change(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
              e.preventDefault();
              if (!shown?.ok && say.trim()) read();
            }}
          />
        </label>
        {problem ? <p className={p('errt')}>{problem}</p> : null}
        {shown && !shown.ok ? <p role="status">{shown.ask ? `${shown.ask} Add that to your sentence` : shown.problem}</p> : null}
        {shown?.ok ? <WhatItDoes draft={shown} /> : null}
        {codeNow !== null ? (
          <details open={code !== null || (shown !== null && !shown.ok)}>
            <summary>See the Code</summary>
            <textarea
              className="os-rule-code"
              aria-label="The rule in Astac"
              spellCheck={false}
              rows={Math.min(14, codeNow.split('\n').length + 1)}
              value={codeNow}
              disabled={busy !== null}
              onChange={(e) => {
                setCode(e.target.value);
                setDraft(null);
                setProblem(null);
              }}
            />
          </details>
        ) : null}
      </div>
    </Dialog>
  );
}

function WhatItDoes({ draft }: { draft: Extract<AstacRuleDraft, { ok: true }> }): JSX.Element {
  const { rule, runs, refused, asked, such } = draft;
  const count = [refused ? `stopped ${refused} ${refused === 1 ? 'thing' : 'things'}` : '', asked ? `asked you about ${asked}` : ''].filter(Boolean).join(' and ');
  return (
    <>
      <section>
        <b>What the rule does</b>
        <dl>
          <dt>About</dt>
          <dd>{up(rule.about)}</dd>
          {rule.lines.map((l, i) => (
            <div key={i}>
              <dt>{l.refuse ? 'Stops it' : 'Asks you'}</dt>
              <dd>{l.words === 'always' ? 'Every time' : l.words ? `When ${l.words}` : 'When its code says so. Plain words can’t put this one exactly, so read the code below'}</dd>
            </div>
          ))}
          <dt>Who</dt>
          <dd>{rule.over.length ? `${some(rule.over)} can do this today` : 'No agent of yours does this today'}</dd>
          {rule.unseen.length ? (
            <>
              <dt>Can’t see</dt>
              <dd>What {some(rule.unseen)} {rule.unseen.length === 1 ? 'does' : 'do'} in a command</dd>
            </>
          ) : null}
        </dl>
      </section>
      <section>
        <b>{runs ? `On your last ${runs === 1 ? 'run' : `${runs} runs`}` : 'On past runs'}</b>
        <span>{!runs ? 'There are no past runs to try it on yet' : count ? `It would have ${count}` : 'It wouldn’t have changed anything'}</span>
        {such.map((s, i) => (
          <div key={i} className="os-rule-run">
            <span>
              {s.who}: {s.what}
            </span>
            <small className={p('muted')}>{dayAndTime(`${s.day}T${s.time}`)}</small>
          </div>
        ))}
        {refused + asked > such.length ? <small className={p('muted')}>and {refused + asked - such.length} more</small> : null}
      </section>
    </>
  );
}
