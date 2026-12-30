import { useCallback, useEffect, useMemo, useState } from 'react';
import { ALWAYS_ASKS_LINE, APPROVAL_POLICY_LABELS, consentSentence, formatUsd, type ApprovalRuleDecision, type Bot, type ComputerAction, type FolderGrant, type OutsideAgentConsent, type StandingGrant } from '@harness/core';
import { useActions, useAppState } from '../../../state/app.js';
import { botById, type AppState } from '../../../state/store.js';
import { BotSigil } from '../../../components/Sigil.js';
import { monthSoFar } from '../../../components/SpendLimit.js';
import { formatRelative } from '../../../lib/format.js';
import { shortLabel } from '../../../lib/ruleServers.js';
import { askFirstOnServer } from '../../../lib/toolSettings.js';
import { useComputerStatus } from '../../../views/settings/computerStatus.js';
import { askAgainToast, permissionCell, standingSub, standingWhat } from '../../../views/Permissions.js';
import { countsLine, groupPermissions, type PermGroup } from '../../../views/PermissionGroups.js';
import { G, p } from '../../p.js';
import { Btn, Pick, Pop } from '../../parts.js';
import { AstacRules } from './AstacRules.js';
import { Ask, errorText, Lead, Quiet, Scard, Sh3, Shl, Srow, Trow, useGo } from './rows.js';

/** Privacy and Security › What Agents Can Do: every yes that was given for good, every rule, and this computer. */

const SAYS: Record<ApprovalRuleDecision, string> = { allow: 'Allowed', ask: 'Asks first', deny: 'Never' };
const STEP = 12;

export function Permissions(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  useEffect(() => void actions.refreshCatalog(), [actions]);
  const bots = state.bots.filter((b) => !b.archived);
  const open = useCallback((botId: string): void => actions.setView({ kind: 'agent', botId, focus: 'approvals' }), [actions]);
  return (
    <>
      <Lead>Paying someone new, deleting, sending as you and anything that can’t be undone always ask you first, whatever is allowed here</Lead>
      <AstacRules />
      <Standing bots={bots} />
      <Rules bots={bots} open={open} />
      <Sh3>Each Agent</Sh3>
      <Scard>
        {bots.length === 0 ? <Quiet>No agents yet. Each one you make shows here, with what it can reach</Quiet> : null}
        {bots.map((b) => {
          const n = b.approvalRules?.length ?? 0;
          const month = formatUsd(monthSoFar(state as AppState, b.id));
          return (
            <button key={b.id} type="button" className={p('crow wl-sr')} onClick={() => open(b.id)}>
              <span className={p('row g12 grow')}>
                <BotSigil id={b.id} name={b.name} size={28} />
                <span className={p('two')}>
                  <span>{b.name}</span>
                  <small>{[APPROVAL_POLICY_LABELS[b.approvalPolicy], n ? (n === 1 ? '1 rule' : `${n} rules`) : '', reach(b, state)].filter(Boolean).join(' · ')}</small>
                </span>
              </span>
              <small className={p('muted num')}>{b.budgetUsd > 0 ? `${month} of ${formatUsd(b.budgetUsd)} this month` : `${month} this month`}</small>
              <G i="chev_r" s={14} />
            </button>
          );
        })}
      </Scard>
      <Outside />
      <ThisComputer />
      <p className={p('muted')}>{ALWAYS_ASKS_LINE}</p>
    </>
  );
}
/** The apps an agent was given, by name. */
function reach(b: Bot, state: AppState): string {
  const names = state.connectors.filter((c) => permissionCell(b, c).given).map((c) => shortLabel(c, state.catalog.find((e) => e.kind === c.kind)));
  return names.length === 0 ? 'no apps' : names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', ');
}

function Standing({ bots }: { bots: readonly Bot[] }): JSX.Element {
  const actions = useActions();
  const [grants, setGrants] = useState<StandingGrant[]>([]);
  const [folders, setFolders] = useState<FolderGrant[]>([]);
  const [all, setAll] = useState(false);
  useEffect(() => {
    let live = true;
    const load = (): void => {
      void actions.ask('permissions.standing', {}).then((g) => live && g && setGrants(g));
      void actions.ask('folders.list', {}).then((g) => live && g && setFolders(g));
    };
    load();
    const offs = [actions.transport.on('folders.updated', load), actions.transport.on('autonomy.updated', load), actions.transport.on('logins.changed', load)];
    return () => {
      live = false;
      offs.forEach((off) => off());
    };
  }, [actions]);
  const nameOf = (id: string): string => bots.find((b) => b.id === id)?.name ?? 'An agent';
  const again = async (g: StandingGrant): Promise<void> => {
    const r = await actions.ask('permissions.askAgain', { id: g.id });
    if (!r) return;
    setGrants((l) => l.filter((x) => x.id !== g.id));
    actions.store.toast('info', askAgainToast(nameOf(g.botId), g).replace('signs in', 'logs in'), {
      label: 'Undo',
      run: () => void actions.ask('permissions.undoAskAgain', { undo: r.undo }).then((back) => back && setGrants((l) => (l.some((x) => x.id === back.id) ? l : [...l, back]))),
    });
  };
  const live = grants.filter((g) => bots.some((b) => b.id === g.botId));
  /* A folder shows once: as a standing yes when it is one. */
  const more = folders.filter((f) => bots.some((b) => b.id === f.botId) && !live.some((g) => g.kind === 'folder' && g.botId === f.botId && g.subject === f.path));
  return (
    <>
      <Sh3 action={live.length > STEP ? <Shl onClick={() => setAll(!all)}>{all ? 'Show Fewer' : `Show All ${live.length}`}</Shl> : null}>Without Asking</Sh3>
      <Scard>
        {live.length + more.length === 0 ? <Quiet>Nothing. When you tell an agent not to ask about something again, it shows up here, and you can take it back</Quiet> : null}
        {(all ? live : live.slice(0, STEP)).map((g) => (
          <Srow key={g.id} end={<Btn onClick={() => void again(g)}>Ask Again</Btn>}>
            <span className={p('row g12')}>
              <BotSigil id={g.botId} name={nameOf(g.botId)} size={28} />
              <span className={p('two')}>
                <span>{standingWhat(g).replaceAll('`', '')}</span>
                <small>{standingSub(nameOf(g.botId), g)}</small>
              </span>
            </span>
          </Srow>
        ))}
        {more.map((f) => (
          <Srow
            key={f.id}
            end={
              <Btn
                onClick={() =>
                  void actions.ask('folders.revoke', { id: f.id }).then((r) => {
                    if (!r) return;
                    setFolders((l) => l.filter((x) => x.id !== f.id));
                    actions.store.toast('info', `${nameOf(f.botId)} asks before it reads that folder now`);
                  })
                }
              >
                Ask Again
              </Btn>
            }
          >
            <span className={p('row g12')}>
              <BotSigil id={f.botId} name={nameOf(f.botId)} size={28} />
              <span className={p('two')}>
                <span>Read files in {f.path}</span>
                <small>{nameOf(f.botId)}</small>
              </span>
            </span>
          </Srow>
        ))}
      </Scard>
    </>
  );
}

function Rules({ bots, open }: { bots: readonly Bot[]; open: (botId: string) => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const { connectors, catalog } = state;
  const [by, setBy] = useState<'app' | 'agent'>('app');
  const [show, setShow] = useState<'all' | ApprovalRuleDecision>('all');
  const [q, setQ] = useState('');
  const [at, setAt] = useState<string | null>(null);
  const [adding, setAdding] = useState<{ x: number; y: number } | null>(null);
  const [sure, setSure] = useState<{ bot: Bot; server: string } | null>(null);
  const [most, setMost] = useState(STEP);
  const label = useCallback(
    (server: string): string => {
      const c = connectors.find((x) => x.kind === server);
      return c ? shortLabel(c, catalog.find((e) => e.kind === server)) : server;
    },
    [connectors, catalog],
  );
  const groups = useMemo(() => groupPermissions(bots, label, { by, query: q, decision: show }), [bots, label, by, q, show]);
  const any = bots.some((b) => (b.approvalRules?.length ?? 0) > 0);
  const askFirst = async (): Promise<void> => {
    if (!sure) return;
    const next = askFirstOnServer(sure.bot, sure.server);
    setSure(null);
    if (!next) return;
    try {
      await actions.updateBot(sure.bot.id, { approvalRules: next.approvalRules });
      actions.store.toast('info', `${sure.bot.name} asks first for everything in ${label(sure.server)} now`);
    } catch (err) {
      actions.store.toast('warn', errorText(err));
    }
  };
  const one = (g: PermGroup): JSX.Element => {
    const on = at === g.key || q.trim() !== '';
    return (
      <div key={g.key} className={p('pr-p', on && 'on')}>
        <button type="button" className={p('crow')} aria-expanded={on} onClick={() => setAt(at === g.key ? null : g.key)}>
          <span className={p('two grow')}>
            <span>{g.label}</span>
            <small className={p('muted')}>{countsLine(g.counts)}</small>
          </span>
          {on ? <G d="M6 15l6-6 6 6" s={16} /> : <G i="chevd2" s={16} />}
        </button>
        {on
          ? g.subs.map((s) => {
              const bot = bots.find((b) => b.id === s.botId);
              return (
                <div key={s.key} className={p('pr-b')}>
                  <div className={p('row g8')}>
                    <BotSigil id={s.botId} name={bot?.name} size={20} />
                    <b className={p('grow')}>{s.label}</b>
                    {bot && s.server && askFirstOnServer(bot, s.server) ? (
                      <Btn kind="ghost sm" onClick={() => setSure({ bot, server: s.server! })}>
                        Always Ask First
                      </Btn>
                    ) : null}
                    <Btn kind="sm" onClick={() => open(s.botId)}>
                      Change
                    </Btn>
                  </div>
                  {s.rules.slice(0, most).map((r, i) => (
                    <div key={i} className={p('row g8 sm')}>
                      <span className={p('grow clip')}>{r.subject}</span>
                      <span className={p('muted')}>{SAYS[r.rule.decision]}</span>
                    </div>
                  ))}
                  {s.rules.length > most ? (
                    <button type="button" className={p('link sm')} onClick={() => setMost(most + 50)}>
                      Show More of {s.rules.length}
                    </button>
                  ) : null}
                </div>
              );
            })
          : null}
      </div>
    );
  };
  return (
    <>
      <Sh3
        action={
          bots.length > 0 ? (
            <Shl
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                if (bots.length === 1) open(bots[0]!.id);
                else setAdding({ x: r.right - 200, y: r.bottom + 6 });
              }}
            >
              Add a Rule
            </Shl>
          ) : null
        }
      >
        Your Rules
      </Sh3>
      {adding ? <Pop at={adding} onClose={() => setAdding(null)} rows={bots.map((b) => ({ label: `For ${b.name}`, run: () => open(b.id) }))} /> : null}
      <Scard>
        {any ? (
          <div className={p('crow')}>
            <label className={p('search grow')}>
              <G i="search" s={14} />
              <input value={q} placeholder="Find a rule" aria-label="Find a rule" autoComplete="off" onChange={(e) => setQ(e.target.value)} />
            </label>
            <Pick
              label="Which rules"
              value={show}
              options={[
                ['all', 'Every Rule'],
                ['ask', 'Asks First'],
                ['allow', 'Allowed'],
                ['deny', 'Never'],
              ]}
              onPick={setShow}
            />
            <Pick
              label="In what order"
              value={by}
              options={[
                ['app', 'By App'],
                ['agent', 'By Agent'],
              ]}
              onPick={setBy}
            />
          </div>
        ) : null}
        {sure ? (
          <Ask title={`Always ask first in ${label(sure.server)}?`} yes="Always Ask" onNo={() => setSure(null)} onYes={() => void askFirst()}>
            {sure.bot.name}’s rules there become one: ask you first. What is never allowed stays that way
          </Ask>
        ) : null}
        {!any ? <Quiet>No rules yet. Agents follow the choice on their own page</Quiet> : groups.length === 0 ? <Quiet>No rule matches that</Quiet> : groups.map(one)}
      </Scard>
    </>
  );
}

/** Claude Code, Codex and the like: each place they may start without asking again. */
function Outside(): JSX.Element | null {
  const actions = useActions();
  const [list, setList] = useState<OutsideAgentConsent[] | null>(null);
  useEffect(() => void actions.ask('outsideAgents.consents.list', {}).then((l) => l && setList(l)), [actions]);
  const forget = async (ids: readonly string[]): Promise<void> => {
    for (const id of ids) {
      const left = await actions.ask('outsideAgents.consents.forget', { id });
      if (left) setList(left);
    }
  };
  if (!list) return null;
  return (
    <>
      <Sh3 action={list.length > 3 ? <Shl onClick={() => void forget(list.map((c) => c.id))}>Ask Again for All</Shl> : null}>Outside Agents</Sh3>
      <Scard>
        {list.length === 0 ? <Quiet>Claude Code, Codex and others ask once before they start somewhere new. Where you said yes shows here</Quiet> : null}
        {list.map((c) => {
          const s = consentSentence(c);
          return (
            <Srow key={c.id} note={c.at ? `Since ${new Date(c.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : undefined} end={<Btn onClick={() => void forget([c.id])}>Ask Again</Btn>}>
              {s.before}
              {s.place}
              {s.after}
            </Srow>
          );
        })}
      </Scard>
    </>
  );
}

/** Which apps on this computer agents may use, stopping them, and the record of what they did. */
function ThisComputer(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const go = useGo();
  const status = useComputerStatus();
  const w = state.workspace;
  const apps = w?.desktopApps ?? [];
  const on = w?.labsDesktop === true;
  const [name, setName] = useState('');
  const [log, setLog] = useState<ComputerAction[] | null>(null);
  const set = (desktopApps: string[]): void => void actions.updateWorkspace({ desktopApps });
  const add = (): void => {
    const n = name.trim();
    if (n && !apps.some((a) => a.toLowerCase() === n.toLowerCase())) set([...apps, n]);
    setName('');
  };
  return (
    <>
      <Sh3>Using This Computer</Sh3>
      <Scard id="sx-desktop">
        {status?.halted ? (
          <Srow note="Nothing on this computer is touched until you say so" end={<Btn onClick={() => void actions.ask('computer.resume', {})}>Let Them Carry On</Btn>}>
            Agents are stopped
          </Srow>
        ) : null}
        <Trow
          name="Agents can use apps here"
          note={status && !status.supported ? 'Not on this kind of computer yet' : 'Only the apps below, only after you say yes for that job, and every step asks. Never a password or a payment'}
          on={on && status?.supported !== false}
          onChange={(to) => (status?.supported === false ? actions.store.toast('info', 'Agents can’t use the apps on this kind of computer yet') : void actions.updateWorkspace({ labsDesktop: to }))}
        />
        {on ? (
          <>
            {apps.map((a) => (
              <Srow
                key={a}
                end={
                  <Btn kind="ghost" onClick={() => set(apps.filter((x) => x !== a))}>
                    Remove
                  </Btn>
                }
              >
                {a}
              </Srow>
            ))}
            <form
              className={p('crow')}
              onSubmit={(e) => {
                e.preventDefault();
                add();
              }}
            >
              <input className="os-in is-wide" value={name} placeholder={status?.platform === 'win32' ? 'An app, like Notepad or Excel' : 'An app, like Notes or Numbers'} aria-label="An app agents may use" autoComplete="off" onChange={(e) => setName(e.target.value)} />
              <button className={p('btn')} disabled={!name.trim()}>
                Add
              </button>
            </form>
          </>
        ) : null}
        <Srow note="Or press Ctrl Alt Esc in any app" end={<Btn onClick={() => void actions.ask('computer.stop', {}).then((r) => r && actions.store.toast('info', 'Stopped. No agent touches this computer until you say so'))}>Stop Now</Btn>}>
          Stop them
        </Srow>
        <Srow note="Every step, kept on this computer" end={<Btn onClick={() => (log ? setLog(null) : void actions.ask('computer.audit', { limit: 100 }).then((a) => setLog(a ?? [])))}>{log ? 'Hide' : 'Show'}</Btn>}>
          What they did here
        </Srow>
        {log?.length === 0 ? <Quiet>Nothing yet</Quiet> : null}
        {log?.map((a) => (
          <Srow key={a.id} note={a.error ?? undefined} end={<small className={p('muted')}>{`${a.outcome === 'done' ? 'Done' : a.outcome === 'refused' ? 'Refused' : 'Failed'} · ${formatRelative(a.createdAt)}`}</small>}>
            {botById(state, a.botId)?.name ?? 'An agent'}: {a.tool.replace(/_/g, ' ')}
            {a.app ? ` in ${a.app}` : ''}
          </Srow>
        ))}
        <Srow
          note="Turned on for everyone in Advanced"
          end={
            <Btn kind="ghost" onClick={() => go('advanced')}>
              Early Features
            </Btn>
          }
        >
          Learning and payments
        </Srow>
      </Scard>
    </>
  );
}
