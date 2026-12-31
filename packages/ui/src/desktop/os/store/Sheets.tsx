import { useEffect, useState } from 'react';
import { composeReport, type Id, type ReportBase } from '@harness/core';
import { useActions, useAppState } from '../../../state/app.js';
import { LobstackMark } from '../../../components/LobstackMark.js';
import { BotSigil } from '../../../components/Sigil.js';
import { openUrl } from '../../../lib/openUrl.js';
import { goApp } from '../../goApp.js';
import { useLock } from '../../machine.js';
import { G, p } from '../../p.js';
import { PinAsk } from '../../PinAsk.js';
import { Btn, Pick } from '../../parts.js';
import { useConnect } from './connect.js';
import type { Here } from './here.js';
import { fits, gb, PACK_FILE, packLine, withPack, type Listing } from './listings.js';
import { Ask, Face, Touches } from './parts.js';

/** The Store's questions: before anything arrives, and before anything goes. */

const Top = ({ l, title, note }: { l: Listing; title: string; note: string }): JSX.Element => (
  <div className={p('row g12')}>
    <Face mark={l.mark} size={48} name={l.name} />
    <span className={p('two')}>
      <b>{title}</b>
      <small className={p('muted')}>{note}</small>
    </span>
  </div>
);
const Cancel = ({ onClose, children = 'Cancel' }: { onClose: () => void; children?: string }): JSX.Element => (
  <Btn kind="subtle" onClick={onClose}>
    {children}
  </Btn>
);

/** An app another one reaches: connect that, then switch this on there. */
export function ConnectThrough({ l, by, onClose }: { l: Listing; by: Listing; onClose: () => void }): JSX.Element {
  const [ready, setReady] = useState(by.have);
  const con = useConnect(by.app!.entry, () => setReady(true));
  return (
    <Ask
      label={`Connect ${l.name}`}
      onClose={onClose}
      foot={
        <>
          <Cancel onClose={onClose}>{ready ? 'Done' : 'Cancel'}</Cancel>
          {ready ? (
            <Btn kind="white" onClick={() => void openUrl('https://mcp.zapier.com')}>
              Open {by.name}
            </Btn>
          ) : (
            con.go
          )}
        </>
      }
    >
      <div className="os-join" aria-hidden="true">
        <Face mark={l.mark} size={56} name={l.name} />
        <i data-on={ready || con.log.waiting ? '' : undefined} />
        <Face mark={by.mark} size={56} name={by.name} />
      </div>
      <div className="os-join-t">
        <b>{ready ? `Now switch on ${l.name}` : `Connect ${l.name}`}</b>
        <small>{ready ? `${by.name} is connected` : `It works through ${by.name}`}</small>
      </div>
      <p className={p('muted')}>
        {ready
          ? `In ${by.name}, open your MCP server, add ${l.name} and pick what agents may do there. They can use it from then on`
          : `You log in to ${by.name} here, then log in to ${l.name} on ${by.name}’s page`}
      </p>
      {ready ? null : con.body}
    </Ask>
  );
}

export function ConnectApp({ l, onClose, onDone }: { l: Listing; onClose: () => void; onDone: (id: Id) => void }): JSX.Element {
  const actions = useActions();
  const entry = l.app!.entry;
  const con = useConnect(entry, (id) => {
    actions.store.toast('info', `${l.name} is connected. Pick which agents can use it`);
    // Asked straight away for one small thing: whether it works is what anyone wants to know next.
    void actions.testConnector(id, { deep: true });
    onDone(id);
  });
  return (
    <Ask
      label={`Connect ${l.name}`}
      onClose={onClose}
      foot={
        l.cannot ? (
          <Btn kind="white" autoFocus onClick={onClose}>
            OK
          </Btn>
        ) : (
          <>
            <Cancel onClose={onClose} />
            {con.go}
          </>
        )
      }
    >
      <div className="os-join" aria-hidden="true">
        <Face mark={l.mark} size={56} name={l.name} />
        <i data-on={con.log.waiting ? '' : undefined} />
        <span className="os-join-us">
          <LobstackMark size={30} />
        </span>
      </div>
      <div className="os-join-t">
        <b>{l.cannot ? `${l.name} isn’t ready yet` : `Connect ${l.name}`}</b>
        {l.cannot ? null : <small>{con.log.waiting ? 'Almost there' : 'You choose which agents get it, after this'}</small>}
      </div>
      {l.cannot ? <p className={p('muted')}>{l.cannot}</p> : con.log.waiting ? null : <Touches l={l} />}
      {l.cannot ? null : con.body}
    </Ask>
  );
}

const MOST = [0.01, 0.05, 0.25, 1, 5] as const;
export function ApproveService({ l, here, onClose }: { l: Listing; here: Here; onClose: () => void }): JSX.Element {
  const actions = useActions();
  const lock = useLock();
  const price = l.service!.usd ?? 0.01;
  const steps = [...new Set([price, ...MOST.filter((n) => n > price)])].slice(0, 5);
  const [most, setMost] = useState(price);
  const [pin, setPin] = useState(false);
  const run = async (typed?: string): Promise<void> => {
    const r = await actions.transport.request('money.approve', { payee: l.service!.host, name: l.name, mostUsd: most, ...(typed ? { pin: typed } : {}) });
    here.setApproved(r.payees);
    actions.store.toast('info', `Agents can pay ${l.name}, up to $${most} at a time`);
    onClose();
  };
  if (pin) return <PinAsk ask={{ icon: <Face mark={l.mark} size={44} name={l.name} />, title: `Approve ${l.name}`, sub: `Up to $${most} at a time, from an agent’s own wallet`, yes: 'Approve', run }} onClose={() => setPin(false)} />;
  return (
    <Ask
      label={`Add ${l.name}`}
      onClose={onClose}
      foot={
        <>
          <Cancel onClose={onClose} />
          <Btn kind="gold" onClick={() => (lock?.hasPin ? setPin(true) : void run().catch((err: unknown) => actions.store.toast('warn', err instanceof Error ? err.message : String(err))))}>
            Approve
          </Btn>
        </>
      }
    >
      <Top l={l} title={`Let Agents Pay ${l.name}?`} note={`${l.service!.host} · ${l.kind}`} />
      <Touches l={l} />
      <div className={p('row g12')}>
        <span className={p('two grow')}>
          <span>The most for one call</span>
          <small className={p('muted')}>Over this, it asks you again</small>
        </span>
        <Pick label="The most for one call" value={String(most)} options={steps.map((n) => [String(n), `$${n}`] as const)} onPick={(v) => setMost(Number(v))} />
      </div>
    </Ask>
  );
}

export function GetModel({ l, here, onClose }: { l: Listing; here: Here; onClose: () => void }): JSX.Element {
  const actions = useActions();
  const { tag } = l.model!;
  const size = here.sizes[tag];
  const room = fits(size, here.detect);
  const on = here.detect?.ollama.running === true;
  const [busy, setBusy] = useState(false);
  const last = here.pulls.find((x) => x.model === tag);
  const get = async (): Promise<void> => {
    setBusy(true);
    const r = await actions.ask('local.pull', { model: tag });
    setBusy(false);
    if (!r) return;
    here.setPulls(r.pulls);
    actions.store.toast('info', `${l.name} is on its way. You can keep working`);
    onClose();
  };
  return (
    <Ask
      label={`Get ${l.name}`}
      onClose={onClose}
      foot={
        <>
          <Cancel onClose={onClose} />
          {on ? (
            <Btn kind="white" disabled={busy} onClick={() => void get()}>
              Install
            </Btn>
          ) : (
            <>
              <Btn onClick={() => void here.readLocal()}>Look Again</Btn>
              <Btn kind="white" onClick={() => void openUrl('https://ollama.com/download')}>
                Get Ollama
              </Btn>
            </>
          )}
        </>
      }
    >
      <Top l={l} title={`Install ${l.name}?`} note={`${l.maker}${size ? ` · ${gb(size)}` : ''}`} />
      {on ? (
        <>
          <Touches l={l} />
          <div className={p('st-sg')}>
            <small className={p('muted')}>On this computer</small>
            <div>{room ? `Uses about ${room.needGb} of ${room.haveGb} GB of memory while it works` : 'Its library doesn’t say how big it is. Ollama checks before it saves it'}</div>
          </div>
          {last?.state === 'failed' ? <small className={p('errt')}>Last time: {last.problem}</small> : null}
        </>
      ) : (
        <p className={p('muted')}>Models on this computer run with Ollama, a free app. It isn’t open here. Get it, open it, then look again</p>
      )}
    </Ask>
  );
}

/** One line in the project's own file, which it shows first. */
export function AddPack({ l, onClose }: { l: Listing; onClose: () => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [id, setId] = useState(state.repos[0]?.id ?? '');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const file = PACK_FILE[l.pack!.lang];
  const repo = state.repos.find((r) => r.id === id);
  useEffect(() => void actions.refreshRepos(), [actions]);
  const add = async (): Promise<void> => {
    setBusy(true);
    setProblem(null);
    try {
      const { files } = await actions.transport.request('code.files', { repoId: id });
      const has = files.includes(file);
      const was = has ? await actions.transport.request('code.read', { repoId: id, path: file }) : null;
      let next: string | null;
      try {
        next = withPack(was?.text ?? null, l);
      } catch {
        throw new Error(`${file} in ${repo?.name ?? 'that project'} can’t be read as it is. Fix it in Lobstack Code first`);
      }
      if (next === null) throw new Error(`${l.name} is already in ${repo?.name ?? 'that project'}`);
      const saved = await actions.transport.request('code.save', { repoId: id, path: file, text: next, hash: was?.hash ?? null });
      if (!saved.ok) throw new Error(`${file} changed while this was open. Press Add again`);
      onClose();
      actions.store.toast('info', `${l.name} is in ${repo?.name}`, {
        label: 'Undo',
        run: () => void (was ? actions.ask('code.save', { repoId: id, path: file, text: was.text ?? '', hash: saved.hash }) : actions.ask('code.discard', { repoId: id, paths: [file] })),
      });
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };
  return (
    <Ask
      label={`Add ${l.name}`}
      onClose={onClose}
      foot={
        <>
          <Cancel onClose={onClose} />
          {state.repos.length === 0 ? (
            <Btn kind="white" onClick={() => (onClose(), goApp('code'))}>
              Open Lobstack Code
            </Btn>
          ) : (
            <Btn kind="white" disabled={busy || !repo} onClick={() => void add()}>
              {busy ? 'Adding…' : 'Add'}
            </Btn>
          )}
        </>
      }
    >
      <Top l={l} title={`Add ${l.name}?`} note={`${l.pack!.lang} · version ${l.pack!.version} · ${l.pack!.from}`} />
      {state.repos.length === 0 ? (
        <p className={p('muted')}>A package goes in a project. Open one in Lobstack Code first</p>
      ) : (
        <>
          <div className={p('mq-pj')}>
            <span>Project</span>
            <Pick label="Project" value={id} options={state.repos.map((r) => [r.id, r.name] as const)} onPick={setId} />
          </div>
          <div className={p('st-sg')}>
            <small className={p('muted')}>It can use</small>
            <div>What {repo?.name} can already use, and nothing more</div>
          </div>
          <div className={p('st-sg')}>
            <small className={p('muted')}>Adds one line to {file}</small>
            <code className={p('mq-ln')}>{packLine(l)}</code>
          </div>
        </>
      )}
      {problem ? (
        <small className={p('errt')} role="alert">
          {problem}
        </small>
      ) : null}
    </Ask>
  );
}

export function RemoveIt({ l, connectorId, here, onClose }: { l: Listing; connectorId: string | null; here: Here; onClose: () => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [busy, setBusy] = useState(false);
  const cid = connectorId ?? l.app?.connectorId ?? null;
  const users = state.bots.filter((b) => !b.archived && (l.app ? cid !== null && b.connectorIds.includes(cid) : l.skill?.skillId ? b.skillIds.includes(l.skill.skillId) : false));
  const says = l.service
    ? 'Agents have to ask you before they pay it again. What was paid stays in your activity'
    : l.app
      ? 'Its saved log-in is deleted from this computer, and there’s no undo. Nothing changes in your account there'
      : l.model
        ? 'Its files are deleted from Ollama. You can get it again any time. Agents that use it go back to the model for new agents'
        : 'Agents stop following it at their next message. If you changed its words, copy them first';
  const go = async (): Promise<void> => {
    setBusy(true);
    let done = false;
    if (l.service) {
      const r = await actions.ask('money.unapprove', { id: l.service.host });
      if (r) here.setApproved(r.payees);
      done = r !== null;
    } else if (l.app && cid) done = await actions.removeConnector(cid);
    else if (l.skill?.skillId) done = await actions.removeSkill(l.skill.skillId);
    else if (l.model) {
      const r = await actions.ask('local.remove', { model: l.model.tag });
      if (r) here.setPulls(r.pulls);
      done = r !== null;
      await here.readLocal();
    }
    setBusy(false);
    if (!done) return;
    actions.store.toast('info', l.service ? `${l.name} asks first again` : `${l.name} is ${l.app ? 'disconnected' : 'uninstalled'}`);
    onClose();
  };
  const verb = l.service ? 'Take It Back' : l.app ? 'Disconnect' : 'Uninstall';
  return (
    <Ask
      label={`${verb} ${l.name}`}
      onClose={onClose}
      foot={
        <>
          <Cancel onClose={onClose}>Keep It</Cancel>
          <Btn kind="white" disabled={busy} onClick={() => void go()}>
            {verb}
          </Btn>
        </>
      }
    >
      <b>{l.service ? `Take Your Yes Back From ${l.name}?` : `${verb} ${l.name}?`}</b>
      <p className={p('muted')}>{says}.</p>
      {users.length > 0 ? (
        <span className={p('row g8')}>
          {users.slice(0, 5).map((b) => (
            <BotSigil key={b.id} id={b.id} name={b.name} size={22} />
          ))}
          <small className={p('muted')}>{users.map((b) => b.name).join(', ')} {users.length === 1 ? 'loses' : 'lose'} it</small>
        </span>
      ) : null}
    </Ask>
  );
}

const WRONG = ['It asks for more than it says', 'It doesn’t work', 'It pretends to be someone else', 'Something else'] as const;
/** What is sent is shown first, whole. */
export function ReportIt({ l, onClose }: { l: Listing; onClose: () => void }): JSX.Element {
  const actions = useActions();
  const [why, setWhy] = useState<string>(WRONG[0]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [base, setBase] = useState<{ base: ReportBase; canSend: boolean } | null>(null);
  const [see, setSee] = useState(false);
  useEffect(() => {
    let live = true;
    void actions.ask('report.prepare', { kind: 'other', what: `Store: ${l.name} (${l.id})`, message: why }).then((r) => live && r && setBase(r));
    return () => {
      live = false;
    };
  }, [actions, l.id, l.name, why]);
  // The daemon's own log has nothing to do with a listing, so it stays here.
  const payload = base ? composeReport({ ...base.base, log: [], logNote: 'Not sent with a report about a listing' }, { note }) : null;
  return (
    <Ask
      label="Report"
      onClose={onClose}
      foot={
        <>
          <Cancel onClose={onClose} />
          <Btn
            kind="white"
            disabled={busy || !payload || !base?.canSend}
            onClick={() => {
              setBusy(true);
              void actions.ask('report.send', { payload: payload! }).then((r) => {
                setBusy(false);
                if (!r) return;
                actions.store.toast('info', 'Sent. A person at Lobstack reads it');
                onClose();
              });
            }}
          >
            Send Report
          </Btn>
        </>
      }
    >
      <b>Report a Problem</b>
      <p className={p('muted')}>A person at Lobstack reads every report.</p>
      <div role="radiogroup" aria-label="What’s wrong">
        {WRONG.map((w) => (
          <label key={w} className={p('st-rad')}>
            <input type="radio" name="st-why" checked={why === w} onChange={() => setWhy(w)} />
            <span>{w}</span>
          </label>
        ))}
      </div>
      <label className={p('fld')}>
        <span>Anything to add</span>
        <input value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      {base && !base.canSend ? <small className={p('mk-warn')}><G i="warn" s={13} /><span>This computer can’t send reports right now</span></small> : null}
      <span>
        <button type="button" className={p('link')} aria-expanded={see} onClick={() => setSee(!see)}>
          {see ? 'Hide What’s Sent' : 'See What’s Sent'}
        </button>
      </span>
      {see && payload ? <pre className={`${p('st-src')} os-log`}>{payload.body}</pre> : null}
    </Ask>
  );
}
