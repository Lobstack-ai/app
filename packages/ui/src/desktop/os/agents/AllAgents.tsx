import { useState } from 'react';
import type { AccessPlace, Bot } from '@harness/core';
import { type AccessLevel, botTemplate, templateAvatar } from '@harness/core';
import { useActions, useAppState } from '../../../state/app.js';
import { BotSigil } from '../../../components/Sigil.js';
import { AppTile } from '../../AppTile.js';
import { Leftovers } from './DeleteAsk.js';
import { doing } from '../../agentsNow.js';
import { AgentModel } from '../../ModelPicker.js';
import { G, p } from '../../p.js';
import { Body, Btn, Head } from '../../parts.js';
import { accessOf, canUse, LEVEL, LevelMenu, PLACE, placeRows, PLACES, takeAllAway } from './access.js';
import { openNewAgent } from './newAgentAt.js';

export type AgentsView = 'list' | 'access';

const appsOf = (state: ReturnType<typeof useAppState>, bot: Bot): Array<{ id: string; kind: string; label: string }> =>
  bot.connectorIds.map((id) => state.connectors.find((c) => c.id === id)).filter((c) => c !== undefined).map((c) => ({ id: c.id, kind: c.kind, label: c.label.split(' — ')[0] ?? c.label }));

function Logos({ apps, max }: { apps: ReturnType<typeof appsOf>; max: number }): JSX.Element | null {
  if (apps.length === 0) return null;
  return (
    <span className={p('ap-ls')} title={apps.map((c) => c.label).join(', ')}>
      {apps.slice(0, max).map((c) => (
        <AppTile key={c.id} kind={c.kind} size={20} />
      ))}
      {apps.length > max ? <small>+{apps.length - max}</small> : null}
    </span>
  );
}

const CELL: Record<AccessLevel, string> = { none: p('pcell p-none'), read: p('pcell p-r'), save: p('pcell p-rw'), ask: p('pcell p-ask') };

/** Every agent, and what each may use. */
export function AllAgents({ front, jobs, view, onView }: { front: boolean; jobs: ReadonlyMap<string, string>; view: AgentsView; onView: (v: AgentsView) => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const bots = state.bots.filter((b) => !b.archived);
  if (bots.length === 0) return <NoAgents front={front} />;
  return (
    <>
      <Head title="All Agents" sub={`${bots.length} on this computer`}>
        <span style={{ marginLeft: 'auto' }} className={p('row g8')}>
          <Btn onClick={() => actions.store.set({ view: { kind: 'apps' }, apps: { filter: 'all', shelf: 'agents' } })}>Get More in the Store</Btn>
          <Btn kind="white" onClick={() => openNewAgent()}>
            New Agent
          </Btn>
        </span>
      </Head>
      <Body front={front} className="scroll ag-pg">
        <div className={p('ag-in')}>
          <div className={p('seg ag-seg')} role="group" aria-label="View">
            {(
              [
                ['list', 'Agents'],
                ['access', 'Access'],
              ] as const
            ).map(([k, name]) => (
              <button key={k} type="button" className={p(view === k && 'on')} aria-pressed={view === k} onClick={() => onView(k)}>
                {name}
              </button>
            ))}
          </div>
          {view === 'list' ? (
            <>
            <div className={p('ag-tw')}>
              <div className={p('ag-t ag-th')}>
                <span>Agent</span>
                <span>Thinks With</span>
                <span>Can Use</span>
                <span>Automations</span>
                <span />
              </div>
              {bots.map((b) => (
                <Row key={b.id} bot={b} job={jobs.get(b.id)} />
              ))}
            </div>
            <Leftovers of="agents" />
            </>
          ) : (
            <Access bots={bots} />
          )}
        </div>
      </Body>
    </>
  );
}

function Row({ bot, job }: { bot: Bot; job: string | undefined }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const now = doing(state, bot, job);
  const autos = state.routines.filter((r) => r.botId === bot.id && r.enabled).length + state.triggers.filter((t) => t.botId === bot.id && t.enabled).length;
  const open = (): void => actions.setView({ kind: 'agent', botId: bot.id });
  return (
    <div className={p('ag-t')} onClick={(e) => !(e.target as Element).closest('button') && open()}>
      <button type="button" className={p('ag-n')} onClick={open}>
        <BotSigil id={bot.id} name={bot.name} size={32} state={now.dot} />
        <span className={p('two')}>
          <b>{bot.name}</b>
          <small className={p('muted clip')}>{now.words}</small>
        </span>
      </button>
      <span>
        <AgentModel bot={bot} />
      </span>
      <span className={p('ap-use')}>
        <span className={p('muted clip')}>{canUse(bot)}</span>
        <Logos apps={appsOf(state, bot)} max={4} />
      </span>
      <span className={p('muted num')}>{autos === 0 ? 'None' : `${autos} on`}</span>
      <G i="chev_r" s={14} />
    </div>
  );
}

function Access({ bots }: { bots: readonly Bot[] }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [menu, setMenu] = useState<{ botId: string; place: AccessPlace; at: { x: number; y: number } } | null>(null);
  const asked = menu ? bots.find((b) => b.id === menu.botId) : undefined;
  return (
    <>
      <div className={p('ag-tw ag-px')}>
        <table className={p('ptab')}>
          <colgroup>
            <col style={{ width: 170 }} />
            {PLACES.map((x) => (
              <col key={x} />
            ))}
            <col style={{ width: 120 }} />
          </colgroup>
          <thead>
            <tr>
              <th>Agent</th>
              {PLACES.map((x) => (
                <th key={x}>{PLACE[x].name}</th>
              ))}
              <th>Apps</th>
            </tr>
          </thead>
          <tbody>
            {bots.map((b) => {
              const has = accessOf(b);
              const apps = appsOf(state, b);
              return (
                <tr key={b.id}>
                  <td>
                    <button type="button" className={p('row g8')} onClick={() => actions.setView({ kind: 'agent', botId: b.id })}>
                      <BotSigil id={b.id} name={b.name} size={24} />
                      {b.name}
                    </button>
                  </td>
                  {PLACES.map((x) => {
                    const v = has[x];
                    return (
                      <td key={x}>
                        <button
                          type="button"
                          className={CELL[v]}
                          aria-label={`${b.name}, ${PLACE[x].name}: ${LEVEL[v]}`}
                          onClick={(e) => {
                            const r = e.currentTarget.getBoundingClientRect();
                            setMenu({ botId: b.id, place: x, at: { x: r.left, y: r.bottom + 4 } });
                          }}
                        >
                          {v === 'none' ? <span aria-hidden="true">—</span> : LEVEL[v]}
                        </button>
                      </td>
                    );
                  })}
                  <td>
                    <button type="button" className={p('pcell', apps.length === 0 && 'p-none')} aria-label={`${b.name}, apps`} onClick={() => actions.setView({ kind: 'agent', botId: b.id })}>
                      {apps.length === 0 ? <span aria-hidden="true">—</span> : <Logos apps={apps} max={3} />}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className={p('row g8')} style={{ marginTop: 12 }}>
        <small className={p('muted grow')}>Sending as you, deleting and paying someone new always ask. That can’t be turned off</small>
        <Btn kind="ghost" onClick={() => void takeAllAway(actions, bots)}>
          Take All Access Away
        </Btn>
      </div>
      {menu && asked ? <LevelMenu at={menu.at} {...placeRows(actions, asked, menu.place)} onClose={() => setMenu(null)} /> : null}
    </>
  );
}

/** The four an empty desktop starts with, each a written-up job. */
const FIRST: ReadonlyArray<readonly [id: string, line: string]> = [
  ['triage', 'Sorts what comes in and drafts replies'],
  ['ledger', 'Finds bills and gets payments ready for you'],
  ['research', 'Compares options and saves what it finds'],
  ['pipeline', 'Gets you ready for calls and writes follow-ups'],
];

function NoAgents({ front }: { front: boolean }): JSX.Element {
  const actions = useActions();
  return (
    <>
      <Head title="All Agents">
        <span style={{ marginLeft: 'auto' }} className={p('row g8')} />
      </Head>
      <Body front={front} className="sx-pg">{/* p('sx-pg'), for the style sheet */}
        <div className={p('sx-in')}>
          <h2>No agents on this computer</h2>
          <p>An agent takes a kind of work off your plate, and asks before it sends, pays or deletes.</p>
          <div className={p('gl')}>
            {FIRST.map(([id, line]) => (
              <Start key={id} id={id} line={line} />
            ))}
            <div className={p('gl-r')}>
              <G i="apps" s={18} />
              <span className={p('two grow')}>
                <span>More agents</span>
                <small className={p('muted')}>Every one is a first draft you check before it exists</small>
              </span>
              <Btn onClick={() => actions.store.set({ view: { kind: 'apps' }, apps: { filter: 'all', shelf: 'agents' } })}>Open Store</Btn>
            </div>
          </div>
        </div>
      </Body>
    </>
  );
}

function Start({ id, line }: { id: string; line: string }): JSX.Element | null {
  const t = botTemplate(id)?.name;
  if (!t) return null;
  return (
    <div className={p('gl-r')}>
      <BotSigil id={id} name={t} size={32} avatar={templateAvatar(id) ?? undefined} />
      <span className={p('two grow')}>
        <span>{t}</span>
        <small className={p('muted')}>{line}</small>
      </span>
      <Btn onClick={() => openNewAgent({ template: id })}>Add</Btn>
    </div>
  );
}
