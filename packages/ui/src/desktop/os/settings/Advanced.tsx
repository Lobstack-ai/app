import { useEffect, useMemo, useState } from 'react';
import { botRuntime, formatUsd, modelsForRuntime, presetOf, type SearchKeyProvider, type SearchSettingsView } from '@harness/core';
import { useActions, useAppState } from '../../../state/app.js';
import { copyText } from '../../../lib/clipboard.js';
import { searchOrder } from '../../../components/WebSearchKeys.js';
import { useComputerStatus } from '../../../views/settings/computerStatus.js';
import { vaultKeyCopy } from '../../../views/settings/Computer.js';
import { G, p } from '../../p.js';
import { Btn, Pick } from '../../parts.js';
import { Limits } from './Limits.js';
import { errorText, Quiet, Scard, Sh3, Srow, Trow, useGo } from './rows.js';

/** System › Advanced: what most people never need, in one place. */

export function Advanced(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const go = useGo();
  const status = useComputerStatus();
  const w = state.workspace;
  const bots = useMemo(() => state.bots.filter((b) => !b.archived && botRuntime(b) === null), [state.bots]);
  const [picked, setPicked] = useState('');
  const bot = bots.find((b) => b.id === picked) ?? bots[0];
  const models = modelsForRuntime(state.models, null);
  const [prices, setPrices] = useState(false);
  const s = state.storage;
  const path = (name: string, value: string | null | undefined): JSX.Element => (
    <Srow
      note={value ?? 'Not kept on disk'}
      end={
        value ? (
          <Btn kind="ghost" onClick={() => void copyText(value).then((ok) => ok && actions.store.toast('info', 'Path copied'))}>
            Copy Path
          </Btn>
        ) : null
      }
    >
      {name}
    </Srow>
  );
  return (
    <>
      <Scard>
        <Trow name="Show advanced" note="Each step an agent takes by its own name, repositories, and an agent’s finer settings" on={!state.simple} onChange={(on) => actions.setSimple(!on)} />
      </Scard>

      <div id="sx-early">
        <Sh3>Early Features</Sh3>
        <Scard>
          <Trow
            name="Agents can use apps here"
            note={status && !status.supported ? 'Not on this kind of computer yet' : 'Only the apps you list in What Agents Can Do, and every step asks'}
            on={w?.labsDesktop === true && status?.supported !== false}
            onChange={(on) => (status?.supported === false ? actions.store.toast('info', 'Agents can’t use the apps on this kind of computer yet') : void actions.updateWorkspace({ labsDesktop: on }))}
          />
          <Trow name="Agents that learn" note="They suggest notes, and ask less once they have earned it" on={w?.labsLearning !== false} onChange={(on) => void actions.updateWorkspace({ labsLearning: on, labsLearningImprovements: on, labsLearningAutonomy: on })} />
          <Trow name="Agent payments" note="Each agent can have a wallet, on Monad’s test network. For new conversations" on={w?.labsPayments === true} onChange={(on) => void actions.updateWorkspace({ labsPayments: on })} />
          <div className={p('crow muted sm')}>Money, deleting and someone new always ask, whatever is on here</div>
        </Scard>
      </div>

      <div id="sx-model-routing">
        <Sh3>Which Models Agents May Use</Sh3>
        <Limits value={w?.modelRouting ?? null} models={models} engine={state.engine} onChange={(modelRouting) => void actions.updateWorkspace({ modelRouting })} />
      </div>
      {bot ? (
        <>
          <Sh3 action={<span style={{ marginLeft: 'auto' }}><Pick label="Which agent" value={bot.id} options={bots.map((b) => [b.id, b.name] as const)} onPick={setPicked} /></span>}>For One Agent</Sh3>
          <Limits
            key={bot.id}
            value={bot.routing?.constraints ?? null}
            inherited={w?.modelRouting ?? null}
            who={bot.name}
            models={models}
            engine={state.engine}
            onChange={(constraints) => void actions.updateBot(bot.id, { routing: { preset: presetOf(bot.modelPolicy, bot.routing), ...(constraints ? { constraints } : {}) } })}
          />
        </>
      ) : null}

      <WebSearch />

      <div id="sx-runs-on">
        <Sh3>Where Agents Run</Sh3>
        <Scard>
          <Srow note={s?.remote ? 'Another computer. They keep working while this one is off' : 'This computer. Automations run while it is on'} end={<Btn onClick={() => go('devices')}>Devices</Btn>}>
            {s?.remote ? 'Somewhere else' : 'Here'}
          </Srow>
        </Scard>
      </div>

      <div id="sx-data">
        <Sh3>Your Data</Sh3>
        <Scard>
          {path('The folder it’s all in', s?.dataDir)}
          {path('Conversations and receipts', s?.dbFile)}
          {path('The log', s?.logFile)}
          <Srow note={s?.vaultKeySource ? vaultKeyCopy(s.vaultKeySource).replace(/\.$/, '') : 'Encrypted on this computer'}>Passwords and keys</Srow>
          <Srow end={<span className={p('muted sm')}>{s?.remote ? 'Anyone on the network with its key' : 'This computer only'}</span>}>Who can reach it</Srow>
          {s?.problems.map((x) => (
            <div key={x} className={p('crow')}>
              <G i="warn" s={16} c="var(--amber)" />
              <span className={p('grow')}>{x}</span>
            </div>
          ))}
          <div className={p('crow muted sm')}>If something is wrong, send the log. It records what happened, never what was said</div>
        </Scard>
      </div>

      {state.simple ? null : (
        <>
          <Sh3>What Models Cost</Sh3>
          <Scard>
            <Srow note="What Spending is worked out from. For each million words or so" end={<Btn onClick={() => setPrices(!prices)}>{prices ? 'Hide' : `Show ${models.length}`}</Btn>}>
              Published prices
            </Srow>
            {prices && models.length === 0 ? <Quiet>Your plan hasn’t said which models it has</Quiet> : null}
            {prices
              ? models.map((m) => (
                  <Srow key={m.id} note={m.id} end={<small className={p('muted num')}>{`${formatUsd(m.inputUsdPerMTok)} in · ${formatUsd(m.outputUsdPerMTok)} out · ${formatUsd(m.cachedInputUsdPerMTok)} seen again`}</small>}>
                    {m.name}
                  </Srow>
                ))
              : null}
          </Scard>
        </>
      )}
    </>
  );
}

const ENGINES: ReadonlyArray<readonly [SearchKeyProvider, string, string]> = [
  ['brave', 'Brave Search', 'api-dashboard.search.brave.com'],
  ['tavily', 'Tavily', 'app.tavily.com'],
];
/** Your own keys for searching. One goes in, and never comes back out: only its last four letters. */
function WebSearch(): JSX.Element {
  const actions = useActions();
  const [v, setV] = useState<SearchSettingsView | null>(null);
  const [text, setText] = useState<Record<SearchKeyProvider, string>>({ brave: '', tavily: '' });
  const [busy, setBusy] = useState(false);
  useEffect(() => void actions.transport.request('search.get', {}).then(setV, () => undefined), [actions]);
  const save = async (provider: SearchKeyProvider, apiKey: string): Promise<void> => {
    setBusy(true);
    try {
      setV(await actions.transport.request('search.set', { provider, apiKey }));
      setText((t) => ({ ...t, [provider]: '' }));
      actions.store.toast('info', apiKey ? 'Saved' : 'Forgotten');
    } catch (err) {
      actions.store.toast('warn', errorText(err));
    }
    setBusy(false);
  };
  return (
    <>
      <Sh3>Searching the Web</Sh3>
      <Scard>
        <Srow note={searchOrder(v).join(', then ')}>What agents search with</Srow>
        {ENGINES.map(([id, name, where]) => {
          const has = v?.[id].hasKey === true;
          return (
            <form
              key={id}
              onSubmit={(e) => {
                e.preventDefault();
                if (text[id].trim()) void save(id, text[id].trim());
              }}
            >
              <Srow
                note={has ? `Saved, ending ${v![id].keyHint.replace(/[^A-Za-z0-9]/g, '')}. ${name} bills you` : `Optional. From ${where}`}
                end={
                  <>
                    <input className="os-in" type="password" autoComplete="new-password" data-secret spellCheck={false} aria-label={`${name} key`} placeholder={has ? 'A new key' : 'Its key'} value={text[id]} onChange={(e) => setText((t) => ({ ...t, [id]: e.target.value }))} />
                    <button className={p('btn')} disabled={busy || !text[id].trim()}>
                      Save
                    </button>
                    {has ? (
                      <Btn kind="ghost" disabled={busy} onClick={() => void save(id, '')}>
                        Forget
                      </Btn>
                    ) : null}
                  </>
                }
              >
                {name}
              </Srow>
            </form>
          );
        })}
      </Scard>
    </>
  );
}
