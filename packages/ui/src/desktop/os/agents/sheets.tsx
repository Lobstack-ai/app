import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  allowLimit,
  APPROVAL_RULE_DECISION_LABELS,
  APPROVAL_RULE_KINDS,
  autonomyOfferText,
  botRuntime,
  confidenceWords,
  DEFAULT_EFFORT,
  EFFORT_LABEL,
  EFFORTS,
  isLiveGrant,
  readAvatar,
  ruleSubject,
  skillLibrary,
  STOCK_AVATARS,
  type ApprovalKind,
  type ApprovalPolicy,
  type ApprovalRule,
  type ApprovalRuleDecision,
  type Bot,
  type Connector,
  type FolderGrant,
  type Improvement,
  type MethodResults,
  type OutsideAccessView,
  type SavedSecret,
  type TableAccessMode,
  type TableSummary,
} from '@harness/core';
import { useActions, useAppState } from '../../../state/app.js';
import { BotSigil } from '../../../components/Sigil.js';
import { LOOKS } from '../../../components/agentLook.js';
import { newRuleId, moveRule, putRule, labelFor } from '../../../components/ApprovalRules.js';
import { useAutonomy } from '../../../components/Autonomy.js';
import { useImprovements } from '../../../components/Improvements.js';
import { imageToAvatar } from '../../../lib/avatarImage.js';
import { copyText } from '../../../lib/clipboard.js';
import { toolLabel } from '../../../lib/connector.js';
import { formatRelative } from '../../../lib/format.js';
import { setAgentNotify, useNotifyPrefs } from '../../../lib/notify.js';
import { dropNote, readNotes, togglePin } from '../../../lib/notes.js';
import { OUTSIDE_APP_LABEL, OUTSIDE_APPS, outsideSetup, type OutsideApp } from '../../../lib/outsideConfig.js';
import { pickFolder } from '../../../lib/platform.js';
import { parseRepoInput } from '@harness/core';
import { rememberLiveTools, toolsForConnector, useRuleServers } from '../../../lib/ruleServers.js';
import { toolSetting, withToolSetting, type ToolSetting } from '../../../lib/toolSettings.js';
import { sharedLine } from '../../../lib/sharing.js';
import { Dialog } from '../../dialog.js';
import { G, p } from '../../p.js';
import { Btn, Link, Pick, Toggle } from '../../parts.js';

const isNo = (d: ApprovalRuleDecision): boolean => d === 'deny';

/** What an agent's page opens: the parts of an agent that take more than a row. */

export type SheetName = 'edit' | 'rules' | 'learned' | 'skills' | 'repo' | 'shares' | 'keys' | 'outside';
interface Of {
  bot: Bot;
  onClose: () => void;
}
const Grow = (): JSX.Element => <span className={p('grow')} />;
const Row = ({ icon, name, note, children }: { icon?: ReactNode; name: ReactNode; note?: ReactNode; children?: ReactNode }): JSX.Element => (
  <div className={p('gl-r')}>
    {icon}
    <span className={p('two grow')}>
      <span>{name}</span>
      {note ? <small className={p('muted')}>{note}</small> : null}
    </span>
    {children}
  </div>
);
const Part = ({ title, end, children }: { title: string; end?: ReactNode; children: ReactNode }): JSX.Element => (
  <section>
    <h3 className={p('gl-h')}>
      {title}
      {end}
    </h3>
    <div className={p('gl')}>{children}</div>
  </section>
);
const Seg = <T extends string>({ label, value, options, onPick }: { label: string; value: T | null; options: ReadonlyArray<readonly [T, string]>; onPick: (v: T) => void }): JSX.Element => (
  <span className={p('cx-seg')} role="group" aria-label={label}>
    {options.map(([k, name]) => (
      <button key={k} type="button" className={p(value === k && 'on')} aria-pressed={value === k} onClick={() => onPick(k)}>
        {name}
      </button>
    ))}
  </span>
);

/* ---------------------------------------------------------------- */
/* Its picture: the design's swatches, and your own                  */
/* ---------------------------------------------------------------- */

const SWATCHES = STOCK_AVATARS.slice(0, 12);

export function Looks({ value, onChange }: { value: string | null; onChange: (v: string | null) => void }): JSX.Element {
  const actions = useActions();
  const file = useRef<HTMLInputElement>(null);
  const own = value?.startsWith('data:') === true;
  const now = readAvatar(value);
  const stock = now.kind === 'stock' ? now.id : null;
  return (
    <div className={p('na-look')}>
      <div className={p('na-cols')}>
        {SWATCHES.map((a) => {
          const look = LOOKS[a.id];
          return <button key={a.id} type="button" className={p('na-col', stock === a.id && 'on')} style={{ background: `linear-gradient(180deg, ${look.from}, ${look.to})` }} aria-label={look.name} title={look.name} onClick={() => onChange(`stock:${a.id}`)} />;
        })}
      </div>
      <Link onClick={() => file.current?.click()}>{own ? 'Change Picture' : 'Upload a Picture'}</Link>
      {own ? <Link onClick={() => onChange(null)}>Remove</Link> : null}
      <input
        ref={file}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void imageToAvatar(f).then(onChange, (err: unknown) => actions.store.toast('warn', err instanceof Error ? err.message : 'Pick a picture under 8 MB'));
        }}
      />
    </div>
  );
}

/* ---------------------------------------------------------------- */
/* Its name, its job and how it works                                */
/* ---------------------------------------------------------------- */

export function EditAgent({ bot, onClose }: Of): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [d, setD] = useState({ name: bot.name, avatar: bot.avatar, role: bot.role, systemPrompt: bot.systemPrompt, billTo: bot.billTo ?? '', thinkingDefault: bot.thinkingDefault ?? DEFAULT_EFFORT });
  const prefs = useNotifyPrefs();
  const taken = state.bots.some((b) => b.id !== bot.id && !b.archived && b.name.trim().toLowerCase() === d.name.trim().toLowerCase());
  const shared = state.sharing.shared ? state.sharing.items[`bot:${bot.id}`] : undefined;
  const outside = botRuntime(bot) !== null;
  const save = async (): Promise<void> => {
    await actions.updateBot(bot.id, { name: d.name.trim(), avatar: d.avatar, role: d.role.trim(), systemPrompt: d.systemPrompt, billTo: d.billTo.trim() || null, thinkingDefault: d.thinkingDefault });
    onClose();
  };
  return (
    <Dialog
      title={`Edit ${bot.name}`}
      sub={shared ? sharedLine(shared) : 'What it is called, and what it is for'}
      className={p('na-dg')}
      onClose={onClose}
      foot={
        <>
          {shared && shared.version > 0 ? <Btn kind="ghost" onClick={() => actions.openSharedHistory({ itemId: shared.itemId, name: bot.name })}>History</Btn> : null}
          <Grow />
          <Btn kind="ghost" onClick={onClose}>
            Cancel
          </Btn>
          <Btn kind="white" disabled={!d.name.trim() || taken} onClick={() => void save()}>
            Save
          </Btn>
        </>
      }
    >
      <div className={p('na-top')}>
        <span id="na-av">
          <BotSigil id={bot.id} name={d.name} size={64} avatar={d.avatar} />
        </span>
        <div className={p('grow')}>
          <input id="na-name" value={d.name} maxLength={40} aria-label="Agent name" placeholder="Name" autoComplete="off" spellCheck={false} onChange={(e) => setD({ ...d, name: e.target.value })} />
          <small className={p(taken ? 'errt' : 'muted')}>{taken ? 'Another agent has that name' : 'You can call it anything'}</small>
        </div>
      </div>
      {outside ? null : <Looks value={d.avatar} onChange={(avatar) => setD({ ...d, avatar })} />}
      <div className={p('na-tb')}>
        <div className={p('na-r')}>
          <span className={p('na-rl')}>Its job</span>
          <div className={p('na-rc')}>
            <label className={p('fld')}>
              <input value={d.role} aria-label="Its job" placeholder="Pays invoices under $200 that arrive in Mail" onChange={(e) => setD({ ...d, role: e.target.value })} />
            </label>
          </div>
        </div>
        <div className={p('na-r')}>
          <span className={p('na-rl')}>How it works</span>
          <div className={p('na-rc')}>
            <label className={p('na-desc')}>
              <textarea rows={7} value={d.systemPrompt} aria-label="How it works" placeholder="What it should do, how, and when to stop and ask you" onChange={(e) => setD({ ...d, systemPrompt: e.target.value })} />
            </label>
            <small className={p('muted')}>It reads this at the start of every conversation</small>
          </div>
        </div>
        {outside ? null : (
          <div className={p('na-r')}>
            <span className={p('na-rl')}>Thinks</span>
            <div className={p('na-rc')}>
              <Seg label="How hard it thinks" value={d.thinkingDefault} options={EFFORTS.map((e) => [e, EFFORT_LABEL[e]] as const)} onPick={(thinkingDefault) => setD({ ...d, thinkingDefault })} />
            </div>
          </div>
        )}
        <div className={p('na-r')}>
          <span className={p('na-rl')}>Tells you</span>
          <div className={p('na-rc')}>
            <div className={p('na-it')}>
              <span className={p('grow')}>When it needs you or has finished, on this device</span>
              <Toggle label={`Notify me about ${bot.name}`} on={prefs.on && !prefs.off.includes(bot.id)} disabled={!prefs.on} onChange={(on) => setAgentNotify(bot.id, on)} />
            </div>
          </div>
        </div>
        <div className={p('na-r')}>
          <span className={p('na-rl')}>For a client</span>
          <div className={p('na-rc')}>
            <label className={p('fld')}>
              <input value={d.billTo} maxLength={60} aria-label="The client its work is for" placeholder={state.workspace?.billTo ? `${state.workspace.billTo}, like everything here` : 'Nobody. Its work is yours'} onChange={(e) => setD({ ...d, billTo: e.target.value })} />
            </label>
          </div>
        </div>
      </div>
    </Dialog>
  );
}

/* ---------------------------------------------------------------- */
/* When it asks: the setting, the rules on top, what it earned       */
/* ---------------------------------------------------------------- */

const POLICY: ReadonlyArray<readonly [ApprovalPolicy, string, string]> = [
  ['ask_always', 'Everything', 'It asks before each thing it does, even reading'],
  ['ask_on_write', 'Changes', 'It reads by itself, and asks before it changes anything'],
  ['auto', 'Only What Must Ask', 'It works on its own. Sending as you, paying someone new and deleting still ask'],
];
const DECIDE = (['allow', 'ask', 'deny'] as const).map((x) => [x, APPROVAL_RULE_DECISION_LABELS[x]] as const);

export function RulesSheet({ bot, onClose }: Of): JSX.Element {
  const actions = useActions();
  const servers = useRuleServers(bot);
  const earned = useAutonomy(bot.id);
  const [making, setMaking] = useState<string | null>(null);
  const rules = bot.approvalRules ?? [];
  const label = labelFor(servers);
  const put = (approvalRules: ApprovalRule[]): void => void actions.updateBot(bot.id, { approvalRules });
  const live = (earned.list?.live ?? []).filter((g) => isLiveGrant(g, Date.now()));
  return (
    <Dialog title="When It Asks" sub={`What ${bot.name} stops for, and what it does by itself`} onClose={onClose} foot={<><Grow /><Btn kind="white" onClick={onClose}>Done</Btn></>}>
      <Part title="It asks about">
        <div className={p('gl-r')}>
          <span className={p('grow muted')}>{POLICY.find(([k]) => k === bot.approvalPolicy)?.[2]}</span>
          <Seg label="What it asks about" value={bot.approvalPolicy} options={POLICY.map(([k, n]) => [k, n] as const)} onPick={(approvalPolicy) => void actions.updateBot(bot.id, { approvalPolicy })} />
        </div>
      </Part>
      <Part title="Except" end={making === null ? <Link onClick={() => setMaking('new')}>Add a Rule</Link> : null}>
        {making === 'new' ? <RuleForm servers={servers} onClose={() => setMaking(null)} onSave={(r) => (put(putRule(rules, r)), setMaking(null))} /> : null}
        {rules.length === 0 && making !== 'new' ? <div className={p('gl-r muted')}>No rules of its own. The first one that fits decides</div> : null}
        {rules.map((r, i) =>
          making === r.id ? (
            <RuleForm key={r.id} rule={r} servers={servers} onClose={() => setMaking(null)} onSave={(x) => (put(putRule(rules, x)), setMaking(null))} />
          ) : (
            <Row key={r.id} icon={<span className={p('wl-n')}>{i + 1}</span>} name={ruleSubject(r, label)} note={allowLimit(r, r.server ? servers.find((s) => s.server === r.server) : undefined) ?? (r.source === 'app' ? 'From Apps on its page' : undefined)}>
              <small className={p(isNo(r.decision) ? 'amb' : 'muted')}>{APPROVAL_RULE_DECISION_LABELS[r.decision]}</small>
              <Btn kind="ghost icon" aria-label={`Move rule ${i + 1} up`} disabled={i === 0} onClick={() => put(moveRule(rules, i, -1))}>
                <G d="M6 15l6-6 6 6" s={14} />
              </Btn>
              <Btn kind="ghost icon" aria-label={`Move rule ${i + 1} down`} disabled={i === rules.length - 1} onClick={() => put(moveRule(rules, i, 1))}>
                <G i="chevd2" s={14} />
              </Btn>
              <Btn kind="ghost icon" aria-label={`Change rule ${i + 1}`} onClick={() => setMaking(r.id)}>
                <G i="edit" s={14} />
              </Btn>
              <Btn
                kind="ghost icon"
                aria-label={`Remove rule ${i + 1}`}
                onClick={() => {
                  put(rules.filter((x) => x.id !== r.id));
                  actions.store.toast('info', 'Rule removed', { label: 'Undo', run: () => put(rules) });
                }}
              >
                <G i="x" s={14} />
              </Btn>
            </Row>
          ),
        )}
      </Part>
      {live.length > 0 ? (
        <Part title="Does Without Asking">
          {live.map((g) => (
            <Row key={g.id} icon={<G i="check" s={18} />} name={g.label} note={`You let it ${formatRelative(g.grantedAt)}. Used ${g.uses === 1 ? 'once' : `${g.uses} times`}${g.expiresAt ? `. Ends ${formatRelative(g.expiresAt)}` : ''}${g.attendedOnly ? '. Only while you’re here' : ''}`}>
              <Btn onClick={() => void actions.ask('autonomy.revoke', { grantId: g.id }).then(earned.reload)}>Ask Me Again</Btn>
            </Row>
          ))}
        </Part>
      ) : null}
      <small className={p('muted')}>Sending as you, deleting and paying someone new always ask. That can’t be turned off</small>
    </Dialog>
  );
}

function RuleForm({ rule, servers, onSave, onClose }: { rule?: ApprovalRule; servers: ReturnType<typeof useRuleServers>; onSave: (r: ApprovalRule) => void; onClose: () => void }): JSX.Element {
  const [kind, setKind] = useState<ApprovalKind | ''>(rule?.kind ?? '');
  const [server, setServer] = useState(rule?.server ?? '');
  const [tool, setTool] = useState(rule?.tool ?? '');
  const [folder, setFolder] = useState(rule?.when?.path?.prefix ?? '');
  const [outside, setOutside] = useState(rule?.when?.path?.outside === true);
  const [channel, setChannel] = useState(rule?.when?.channel ?? '');
  const [decision, setDecision] = useState<ApprovalRuleDecision>(rule?.decision ?? 'ask');
  const alone = kind === 'write' || kind === 'shell';
  const at = servers.find((s) => s.server === server);
  const path = kind === 'write' && folder.trim() ? { prefix: folder.trim(), ...(outside ? { outside: true } : {}) } : null;
  const to = server && !alone && channel.trim() ? channel.trim().replace(/^#/, '') : null;
  const next: ApprovalRule = {
    id: rule?.id ?? newRuleId(),
    kind: kind || null,
    server: alone ? null : server || null,
    tool: server && !alone && tool.trim() ? tool.trim() : null,
    ...(path || to ? { when: { ...(path ? { path } : {}), ...(to ? { channel: to } : {}) } } : {}),
    ...(rule?.changes ? { changes: true } : {}),
    decision,
    ...(rule?.source ? { source: rule.source } : {}),
  };
  return (
    <form
      className={p('au-f')}
      style={{ padding: 16 }}
      onSubmit={(e) => {
        e.preventDefault();
        onSave(next);
      }}
    >
      <div className={p('fld')}>
        <span>When it wants to</span>
        <div className={p('au-w')}>
          <Pick label="What it wants to do" value={kind} options={[['', 'Do Anything'] as const, ...APPROVAL_RULE_KINDS.map((k) => [k.kind, k.verb] as const)]} onPick={setKind} />
          {alone ? null : <Pick label="Where" value={server} options={[['', 'Anywhere'] as const, ...servers.map((s) => [s.server, `In ${s.label}`] as const)]} onPick={(v) => (setServer(v), setTool(''))} />}
          {server && !alone && (at?.tools.length ?? 0) > 0 ? <Pick label="Which action" value={tool} options={[['', 'Every Action'] as const, ...[...new Set([...(tool ? [tool] : []), ...at!.tools])].map((t) => [t, toolLabel(t)] as const)]} onPick={setTool} /> : null}
        </div>
      </div>
      {kind === 'write' ? (
        <div className={p('fld')}>
          <span>Only for files</span>
          <div className={p('au-w')}>
            <Seg label="In or outside a folder" value={outside ? 'out' : 'in'} options={[['in', 'In'], ['out', 'Outside']]} onPick={(v) => setOutside(v === 'out')} />
            <input className="os-grow" value={folder} placeholder="reports. Empty: any file" aria-label="Folder" onChange={(e) => setFolder(e.target.value)} />
          </div>
        </div>
      ) : null}
      {server && !alone ? (
        <label className={p('fld')}>
          <span>Only to a channel</span>
          <input value={channel} placeholder="Any" onChange={(e) => setChannel(e.target.value)} />
        </label>
      ) : null}
      <div className={p('fld')}>
        <span>Then</span>
        <div className={p('au-w')}>
          <Seg label="Then" value={decision} options={DECIDE} onPick={setDecision} />
        </div>
      </div>
      <p className={p('muted')}>
        <b>{ruleSubject(next, labelFor(servers))}</b>: {APPROVAL_RULE_DECISION_LABELS[decision].toLowerCase()}. {allowLimit(next, at)}
      </p>
      <div className={p('row g8')}>
        <Grow />
        <Btn onClick={onClose}>Cancel</Btn>
        <button type="submit" className={p('btn white')}>
          Save
        </button>
      </div>
    </form>
  );
}

/* ---- one app's actions, one by one ---- */

export function AppActions({ bot, app, name, onClose }: Of & { app: Connector; name: string }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const entry = state.catalog.find((c) => c.kind === app.kind);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState('');
  const { tools, isLive } = toolsForConnector(app, entry, bot);
  const shown = tools.filter((t) => toolLabel(t).toLowerCase().includes(q.trim().toLowerCase()));
  const check = async (): Promise<void> => {
    setBusy(true);
    const r = await actions.testConnector(app.id, { deep: true });
    setBusy(false);
    if (r?.tools) rememberLiveTools(app.id, r.tools);
  };
  return (
    <Dialog
      title={`${name}, Action by Action`}
      sub={`What ${bot.name} may do there. Nothing picked: it follows its rules`}
      onClose={onClose}
      foot={
        <>
          <Btn kind="ghost" disabled={busy} onClick={() => void check()}>
            {busy ? 'Asking the App…' : isLive ? 'Look Again' : 'Ask the App What It Can Do'}
          </Btn>
          <Grow />
          <Btn kind="white" onClick={onClose}>
            Done
          </Btn>
        </>
      }
    >
      {tools.length > 12 ? (
        <label className={p('fld')}>
          <input value={q} aria-label="Find an action" placeholder="Find an action" onChange={(e) => setQ(e.target.value)} />
        </label>
      ) : null}
      <div className={p('gl')}>
        {shown.length === 0 ? <div className={p('gl-r muted')}>{tools.length === 0 ? 'Nothing is known yet. Ask the app' : 'No action like that'}</div> : null}
        {shown.map((t) => {
          const now = toolSetting(bot, app.kind, t);
          return (
            <Row key={t} name={toolLabel(t)}>
              <Seg<Exclude<ToolSetting, null>>
                label={toolLabel(t)}
                value={now}
                options={[
                  ['allow', 'Allow'],
                  ['ask', 'Ask'],
                  ['off', 'Off'],
                ]}
                onPick={(v) => void actions.updateBot(bot.id, withToolSetting(bot, app.kind, t, now === v ? null : v))}
              />
            </Row>
          );
        })}
      </div>
      {isLive ? null : <small className={p('muted')}>These are examples until the app is asked</small>}
    </Dialog>
  );
}

/* ---------------------------------------------------------------- */
/* What it learned                                                   */
/* ---------------------------------------------------------------- */

/** A suggestion as one question a person can answer. */
export function suggestion(i: Improvement, bot: Bot, skillName: (id: string | null) => string): { title: string; note: string; yes: string } {
  const lower = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1).replace(/\.$/, '');
  if (i.kind === 'autonomy_grant') return { title: autonomyOfferText(bot.name, i.evidence.length, i.afterText), note: 'One no, and it asks again. Never for money, sending or deleting', yes: 'Stop Asking' };
  if (i.kind === 'skill_edit') return { title: `Change “${skillName(i.targetId)}”: ${lower(i.afterText)}?`, note: i.rationale || confidenceWords(i), yes: 'Make the Change' };
  if (i.kind === 'memory_forget') return { title: `Have ${bot.name} forget “${lower(i.afterText)}”?`, note: i.rationale || confidenceWords(i), yes: 'Forget It' };
  return { title: `Tell ${bot.name}: ${lower(i.afterText)}?`, note: i.rationale || confidenceWords(i), yes: `Tell ${bot.name}` };
}

export function LearnedSheet({ bot, onClose }: Of): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const { list, reload } = useImprovements(bot.id);
  const [busy, setBusy] = useState(false);
  const [words, setWords] = useState<{ id: string; text: string } | null>(null);
  const [notes, setNotes] = useState<string | null>(null);
  const [sent, setSent] = useState<MethodResults['bot.memoryPreview'] | null>(null);
  const skill = (id: string | null): string => state.skills.find((s) => s.id === id)?.title ?? 'a skill';
  const act = async (work: Promise<unknown>): Promise<void> => {
    setBusy(true);
    await work;
    setBusy(false);
    setWords(null);
    reload();
  };
  const learning = state.workspace?.labsLearning !== false;
  const lines = readNotes(bot.profileMd).filter((n) => !n.heading);
  const setMd = (profileMd: string): void => void actions.updateBot(bot.id, { profileMd });
  const why = (i: Improvement): void => {
    const l = i.evidence.map((e) => list?.links[e.id]).find((x) => x !== undefined);
    if (!l) return;
    onClose();
    if (l.threadId) void actions.openThreadAt(l.threadId, l.messageId);
    else if (l.runId) actions.setView({ kind: 'run', runId: l.runId });
  };
  return (
    <Dialog title={`What ${bot.name} Learned`} sub="From working with you. It reads all of this before every job" onClose={onClose} foot={<><Grow /><Btn kind="white" onClick={onClose}>Done</Btn></>}>
      {learning ? (
        <Part
          title="Suggested"
          end={
            (list?.proposed.length ?? 0) > 1 ? (
              <Link disabled={busy} onClick={() => void act(actions.ask('improvements.keepAll', { botId: bot.id }))}>
                Keep All
              </Link>
            ) : (
              <Link disabled={busy} onClick={() => void act(actions.ask('improvements.review', { botId: bot.id }).then((r) => r && actions.store.toast('info', r.skipped ?? (r.proposed === 0 ? 'Nothing new to suggest' : r.proposed === 1 ? '1 suggestion' : `${r.proposed} suggestions`))))}>
                Look Now
              </Link>
            )
          }
        >
          {list === null ? <div className={p('gl-r muted')}>Reading…</div> : null}
          {list?.proposed.length === 0 ? <div className={p('gl-r muted')}>Nothing right now. Corrections you repeat show up here</div> : null}
          {list?.proposed.map((i) => {
            const s = suggestion(i, bot, skill);
            const plain = i.kind !== 'autonomy_grant' && i.kind !== 'memory_forget';
            return words?.id === i.id ? (
              <form
                key={i.id}
                className={p('gl-r told-f')}
                onSubmit={(e) => {
                  e.preventDefault();
                  if (words.text.trim()) void act(actions.ask('improvements.keep', { id: i.id, text: words.text.trim() }));
                }}
              >
                <input autoFocus value={words.text} aria-label="In your words" onChange={(e) => setWords({ id: i.id, text: e.target.value })} />
                <button type="submit" className={p('btn')} disabled={busy || !words.text.trim()}>
                  Keep
                </button>
              </form>
            ) : (
              <Row key={i.id} name={s.title} note={s.note}>
                {i.evidence.some((e) => list.links[e.id]) ? <Btn kind="ghost" onClick={() => why(i)}>Why</Btn> : null}
                {plain ? <Btn kind="ghost" onClick={() => setWords({ id: i.id, text: i.afterText })}>Reword</Btn> : null}
                {i.kind === 'autonomy_grant' ? <Btn kind="ghost" disabled={busy} onClick={() => void act(actions.ask('improvements.keep', { id: i.id, trial: true }))}>For 7 Days</Btn> : null}
                <Btn kind="ghost" disabled={busy} onClick={() => void act(actions.ask('improvements.reject', { id: i.id }))}>
                  No Thanks
                </Btn>
                <Btn disabled={busy} onClick={() => void act(actions.ask('improvements.keep', { id: i.id }))}>
                  {s.yes}
                </Btn>
              </Row>
            );
          })}
        </Part>
      ) : null}
      <Part title="Its Notes" end={<Link onClick={() => (notes === null ? setNotes(bot.profileMd) : (setMd(notes), setNotes(null)))}>{notes === null ? 'Edit as Text' : 'Save'}</Link>}>
        {notes !== null ? (
          <label className={p('na-desc')}>
            <textarea rows={8} value={notes} aria-label="Its notes" onChange={(e) => setNotes(e.target.value)} />
          </label>
        ) : lines.length === 0 ? (
          <div className={p('gl-r muted')}>Nothing yet. It writes a line when you correct it or say how you like things</div>
        ) : (
          lines.map((n) => (
            <Row key={n.line} icon={<G d="M5 5h14v10H11l-4 4v-4H5z" s={18} />} name={n.text} note={n.pinned ? 'Always kept in mind' : undefined}>
              <Btn kind="ghost" onClick={() => setMd(togglePin(bot.profileMd, n.line))}>
                {n.pinned ? 'Unpin' : 'Pin'}
              </Btn>
              <Btn
                kind="ghost icon"
                aria-label={`Forget: ${n.text}`}
                title="Forget This"
                onClick={() => {
                  const was = bot.profileMd;
                  setMd(dropNote(was, n.line));
                  actions.store.toast('info', `${bot.name} forgot that`, { label: 'Undo', run: () => setMd(was) });
                }}
              >
                <G i="x" s={14} />
              </Btn>
            </Row>
          ))
        )}
      </Part>
      {learning && (list?.history.length ?? 0) > 0 ? (
        <Part title="Decided">
          {list!.history.slice(0, 8).map((i) => (
            <Row key={i.id} name={i.afterText} note={{ kept: 'You kept it', edited: 'You kept it, in your words', rejected: 'You said no', expired: 'It ran out', undone: 'You took it back', proposed: '' }[i.status]}>
              {i.status === 'kept' || i.status === 'edited' ? <Btn kind="ghost" disabled={busy} onClick={() => void act(actions.ask('improvements.undo', { id: i.id }))}>Take It Back</Btn> : null}
            </Row>
          ))}
        </Part>
      ) : null}
      {learning ? (
        <Part title="How It Learns">
          <Row name="Suggest what to remember after work" note="Costs a few cents a day at most">
            <Toggle label="Suggest what to remember after work" on={bot.learningEnabled !== false} onChange={(learningEnabled) => void actions.updateBot(bot.id, { learningEnabled })} />
          </Row>
          {state.workspace?.labsLearningAutonomy !== false ? (
            <Row name="Offer to stop asking" note="For something you said yes to many times, never changed">
              <Toggle label="Offer to stop asking" on={bot.autonomyEnabled !== false} onChange={(autonomyEnabled) => void actions.updateBot(bot.id, { autonomyEnabled })} />
            </Row>
          ) : null}
          <Row name="What is sent with its next message" note={sent ? (sent.omitted.notes > 0 ? `${sent.omitted.notes} ${sent.omitted.notes === 1 ? 'note doesn’t' : 'notes don’t'} fit and stay behind. Pinned ones always go` : 'All of it') : 'Exactly what the model reads about you'}>
            <Btn onClick={() => (sent ? setSent(null) : void actions.memoryPreview(bot.id).then(setSent))}>{sent ? 'Hide' : 'Show'}</Btn>
          </Row>
          {sent ? <pre className={p('na-code')}>{sent.text || 'Nothing yet'}</pre> : null}
        </Part>
      ) : null}
    </Dialog>
  );
}

/* ---------------------------------------------------------------- */
/* Knowledge: the skills it follows                                  */
/* ---------------------------------------------------------------- */

export function SkillsSheet({ bot, onClose }: Of): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const has = state.skills.filter((s) => bot.skillIds.includes(s.id));
  const hit = (a: string, b: string): boolean => `${a} ${b}`.toLowerCase().includes(q.trim().toLowerCase());
  const here = state.skills.filter((s) => !bot.skillIds.includes(s.id) && hit(s.title, s.description));
  const more = useMemo(() => skillLibrary(state.skills.map((s) => s.slug)).filter((e) => !e.installed), [state.skills]).filter((e) => hit(e.title, e.description));
  const set = (skillIds: string[]): void => void actions.updateBot(bot.id, { skillIds });
  const row = (key: string, title: string, note: string, end: ReactNode): JSX.Element => (
    <Row key={key} icon={<G i="book" s={18} />} name={title} note={note}>
      {end}
    </Row>
  );
  return (
    <Dialog
      title="Knowledge"
      sub={`Ways of working ${bot.name} follows`}
      onClose={onClose}
      foot={
        <>
          <Btn kind="ghost" onClick={() => (onClose(), actions.store.set({ view: { kind: 'apps' }, apps: { filter: 'skills', shelf: 'skills' } }))}>
            Open the Store
          </Btn>
          <Grow />
          <Btn kind="white" onClick={onClose}>
            Done
          </Btn>
        </>
      }
    >
      <Part title={`${bot.name} Follows`}>
        {has.length === 0 ? <div className={p('gl-r muted')}>Nothing yet</div> : null}
        {has.map((s) => row(s.id, s.title, s.description, <Btn kind="ghost" onClick={() => set(bot.skillIds.filter((id) => id !== s.id))}>Take Away</Btn>))}
      </Part>
      <label className={p('fld')}>
        <input value={q} aria-label="Find something it can follow" placeholder="Find something it can follow" onChange={(e) => setQ(e.target.value)} />
      </label>
      <Part title="On This Computer">
        {here.length === 0 ? <div className={p('gl-r muted')}>{q ? 'Nothing like that' : 'It already has everything here'}</div> : null}
        {here.slice(0, 30).map((s) => row(s.id, s.title, s.description, <Btn onClick={() => set([...bot.skillIds, s.id])}>Give It</Btn>))}
      </Part>
      {q.trim() ? (
        <Part title="In the Store">
          {more.length === 0 ? <div className={p('gl-r muted')}>Nothing like that</div> : null}
          {more.slice(0, 12).map((e) =>
            row(
              e.slug,
              e.title,
              e.description,
              <Btn
                disabled={busy !== null}
                onClick={() => {
                  setBusy(e.slug);
                  void actions.addSkillFromLibrary(e.slug).then((s) => {
                    setBusy(null);
                    if (s) set([...bot.skillIds, s.id]);
                  });
                }}
              >
                {busy === e.slug ? 'Getting It' : 'Get'}
              </Btn>,
            ),
          )}
        </Part>
      ) : null}
    </Dialog>
  );
}

/* ---------------------------------------------------------------- */
/* The project it works in                                           */
/* ---------------------------------------------------------------- */

export function RepoSheet({ bot, onClose }: Of): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [typed, setTyped] = useState('');
  const [token, setToken] = useState('');
  const [needs, setNeeds] = useState(false);
  const [offer, setOffer] = useState<{ path: string; name: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const bind = async (repoId: string | null): Promise<void> => {
    await actions.updateBot(bot.id, { repoId });
  };
  const add = async (input: Parameters<typeof actions.addRepo>[0]): Promise<void> => {
    const repo = await actions.addRepo(input);
    if (!repo) return;
    await bind(repo.id);
    onClose();
  };
  const go = (raw: string): Promise<void> => {
    if (busy) return Promise.resolve();
    setBusy(true);
    return look(raw).finally(() => setBusy(false));
  };
  const look = async (raw: string): Promise<void> => {
    setProblem(null);
    const at = parseRepoInput(raw);
    if (at.kind === 'empty') return;
    if (at.kind === 'invalid') return setProblem(at.message);
    if (at.kind === 'local') {
      const d = await actions.detectLocalRepo(at.path);
      if (!d.ok) return setProblem(d.message);
      if (d.kind === 'plain') return setOffer({ path: at.path, name: d.name });
      return add(d.kind === 'clone' ? { name: d.name, remoteUrl: d.remoteUrl } : { name: d.name, kind: 'local', remoteUrl: at.path });
    }
    const lender = state.connectors.find((c) => c.credentialRef && c.kind === at.host);
    const using = token.trim() ? { token: token.trim() } : needs && lender ? { useConnector: lender.id } : {};
    let probe = await actions.probeRepo({ remoteUrl: at.httpsUrl, ...using });
    if (probe.needsAuth && lender && !token.trim()) {
      probe = await actions.probeRepo({ remoteUrl: at.httpsUrl, useConnector: lender.id });
      if (probe.reachable) return add({ name: at.name, remoteUrl: at.httpsUrl, useConnector: lender.id, ...(probe.defaultBranch ? { defaultBranch: probe.defaultBranch } : {}) });
    }
    if (probe.needsAuth) {
      setNeeds(true);
      return setProblem(token.trim() ? 'That token can’t open it' : 'It is private. Paste a token that can read it');
    }
    if (!probe.reachable) return setProblem('Nothing answered at that address');
    return add({ name: at.name, remoteUrl: at.httpsUrl, ...using, ...(probe.defaultBranch ? { defaultBranch: probe.defaultBranch } : {}) });
  };
  return (
    <Dialog title="The Project It Works In" sub="It works on its own copy, on a branch. Nothing of yours changes until you say so" onClose={onClose} foot={<><Grow /><Btn kind="white" onClick={onClose}>Done</Btn></>}>
      <div className={p('gl')}>
        <Row icon={<G i="x" s={18} />} name="None" note="It can’t run commands without one">
          {bot.repoId === null ? <G i="check" s={16} /> : <Btn onClick={() => void bind(null)}>Choose</Btn>}
        </Row>
        {state.repos.map((r) => (
          <Row key={r.id} icon={<G i="folder" s={18} />} name={r.name} note={r.state === 'ready' ? r.remoteUrl : r.state === 'error' ? (r.error ?? 'It couldn’t be copied') : 'Copying it…'}>
            {bot.repoId === r.id ? <G i="check" s={16} /> : <Btn onClick={() => void bind(r.id)}>Choose</Btn>}
          </Row>
        ))}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void go(typed);
        }}
      >
        <div className={p('fld')}>
          <span>Add another</span>
          <div className={p('au-w')}>
            <input className="os-grow" value={typed} aria-label="A link or a folder" placeholder="A link, like github.com/acme/app, or a folder" spellCheck={false} onChange={(e) => (setTyped(e.target.value), setProblem(null), setNeeds(false), setOffer(null))} />
            <Btn onClick={() => void pickFolder().then((f) => f && (setTyped(f), void go(f)))}>Choose a Folder…</Btn>
            <button type="submit" className={p('btn white')} disabled={busy || !typed.trim()}>
              {busy ? 'Looking…' : 'Add'}
            </button>
          </div>
        </div>
        {needs ? (
          <label className={p('fld')}>
            <span>Token</span>
            <input type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} />
          </label>
        ) : null}
        {problem ? (
          <small className={p('errt')} role="alert">
            {problem}
          </small>
        ) : null}
      </form>
      {offer ? (
        <div className={p('gl')}>
          <Row name={`Start keeping versions of ${offer.name}?`} note="Its files stay as they are. A hidden folder keeps every version from now on">
            <Btn onClick={() => setOffer(null)}>No</Btn>
            <Btn
              kind="white"
              disabled={busy}
              onClick={() =>
                void (async () => {
                  const out = await actions.initRepoFolder(offer.path);
                  if (!out.ok) return setProblem(out.message);
                  await add({ name: out.name, kind: 'local', remoteUrl: offer.path });
                })()
              }
            >
              Start
            </Btn>
          </Row>
        </div>
      ) : null}
    </Dialog>
  );
}

/* ---------------------------------------------------------------- */
/* Folders and tables you share with it                              */
/* ---------------------------------------------------------------- */

export function SharesSheet({ bot, onClose }: Of): JSX.Element {
  const actions = useActions();
  const [folders, setFolders] = useState<FolderGrant[] | null>(null);
  const [tables, setTables] = useState<TableSummary[] | null>(null);
  const load = useCallback(() => {
    void actions.ask('folders.list', { botId: bot.id }).then((f) => f && setFolders(f));
    void actions.ask('table.list', {}).then((t) => t && setTables(t));
  }, [actions, bot.id]);
  useEffect(() => {
    load();
    const offs = [actions.listen('folders.updated', load), actions.listen('table.changed', load)];
    return () => offs.forEach((off) => off());
  }, [actions, load]);
  return (
    <Dialog title="Folders and Tables" sub={`What you share with ${bot.name}, besides its own folder`} onClose={onClose} foot={<><Grow /><Btn kind="white" onClick={onClose}>Done</Btn></>}>
      <Part title="Folders">
        {folders?.length === 0 ? <div className={p('gl-r muted')}>None. When it needs a file, it asks, and you can share the folder from there</div> : null}
        {folders?.map((f) => (
          <Row key={f.id} icon={<G i="folder" s={18} />} name={f.path.split(/[\\/]/).filter(Boolean).at(-1) ?? f.path} note={`${f.path} · Read ${f.uses === 1 ? 'once' : `${f.uses ?? 0} times`}`}>
            <Btn kind="ghost" onClick={() => void actions.ask('folders.revoke', { id: f.id }).then(load)}>
              Stop Sharing
            </Btn>
          </Row>
        ))}
      </Part>
      <Part title="Tables" end={<Link onClick={() => (onClose(), actions.setView({ kind: 'tables' }))}>Open Tables</Link>}>
        {tables?.length === 0 ? <div className={p('gl-r muted')}>No tables yet</div> : null}
        {tables?.map((t) => {
          const mode = t.access.find((a) => a.botId === bot.id)?.mode ?? 'none';
          return (
            <Row key={t.id} icon={<G i="table" s={18} />} name={t.name}>
              <Pick
                label={t.name}
                value={mode as TableAccessMode | 'none'}
                options={[
                  ['none', 'No Access'],
                  ['read', 'Read'],
                  ['write', 'Read and Change'],
                ]}
                onPick={(m) => void actions.ask('table.setAccess', { tableId: t.id, botId: bot.id, mode: m === 'none' ? null : m }).then(load)}
              />
            </Row>
          );
        })}
      </Part>
    </Dialog>
  );
}

/* ---------------------------------------------------------------- */
/* Saved keys it may use, and sites it is logged in to               */
/* ---------------------------------------------------------------- */

export function KeysSheet({ bot, onClose }: Of): JSX.Element {
  const actions = useActions();
  const [keys, setKeys] = useState<SavedSecret[] | null>(null);
  const [site, setSite] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => void actions.ask('secret.list', {}).then((k) => k && setKeys(k)), [actions]);
  useEffect(() => {
    load();
    return actions.listen('credentials.changed', load);
  }, [actions, load]);
  const login = async (): Promise<void> => {
    setBusy(true);
    const ok = await actions.botBrowserSignIn(bot.id, site.trim());
    setBusy(false);
    if (!ok) return;
    setSite('');
    actions.store.toast('info', `A window is open for ${bot.name}. Log in there, then close it`);
  };
  return (
    <Dialog title="Keys and Logins" sub={`${bot.name} uses them without ever seeing what’s in them`} onClose={onClose} foot={<><Btn kind="ghost" onClick={() => (onClose(), actions.store.openSettings('vault'))}>Passwords and Keys</Btn><Grow /><Btn kind="white" onClick={onClose}>Done</Btn></>}>
      <Part title="Saved Keys">
        {keys?.length === 0 ? <div className={p('gl-r muted')}>None saved. When it needs one, it asks you in the chat</div> : null}
        {keys?.map((s) => (
          <Row key={s.id} icon={<G i="key" s={18} />} name={s.name} note={s.description || undefined}>
            <Toggle label={`Let ${bot.name} use ${s.name}`} on={s.agents.includes(bot.id)} onChange={(on) => void actions.saveCredential('secret.save', { id: s.id, name: s.name, agents: on ? [...s.agents, bot.id] : s.agents.filter((a) => a !== bot.id) }).then(load)} />
          </Row>
        ))}
      </Part>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (site.trim() && !busy) void login();
        }}
      >
        <div className={p('fld')}>
          <span>Log it in to a site</span>
          <div className={p('au-w')}>
            <input className="os-grow" value={site} aria-label="Site" placeholder="app.example.com/login" spellCheck={false} onChange={(e) => setSite(e.target.value)} />
            <button type="submit" className={p('btn')} disabled={busy || !site.trim()}>
              Open a Window
            </button>
          </div>
        </div>
        <small className={p('muted')}>You log in the way you always do. No agent sees what you type, and it stays logged in after</small>
      </form>
    </Dialog>
  );
}

/* ---------------------------------------------------------------- */
/* Used from another app                                             */
/* ---------------------------------------------------------------- */

export function OutsideSheet({ bot, onClose }: Of): JSX.Element {
  const actions = useActions();
  const [view, setView] = useState<OutsideAccessView | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const [app, setApp] = useState<OutsideApp>('claude-code');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void actions.ask('outsideAccess.get', { botId: bot.id }).then((v) => live && v && setView(v));
    return () => {
      live = false;
    };
  }, [actions, bot.id]);
  const make = async (): Promise<void> => {
    setBusy(true);
    const made = await actions.ask('outsideAccess.create', { botId: bot.id });
    setBusy(false);
    if (!made) return;
    setView(made);
    setKey(made.key);
  };
  const off = async (): Promise<void> => {
    const v = await actions.ask('outsideAccess.revoke', { botId: bot.id });
    if (v) setView(v);
    setKey(null);
  };
  const setup = view?.on && view.command && view.script ? outsideSetup(app, { agentId: bot.id, agentName: bot.name, command: view.command, script: view.script, key }) : null;
  return (
    <Dialog title="Use It from Another App" sub={`Claude Code, Codex or Cursor can work as ${bot.name}, with its apps and memory`} onClose={onClose} foot={<><Grow /><Btn kind="white" onClick={onClose}>Done</Btn></>}>
      <div className={p('gl')}>
        <Row
          name={view?.on ? 'On' : 'Off'}
          note={!view ? 'Reading…' : !view.available ? 'The way in didn’t open this time. Restart LobstackOS to try again' : view.lastUsedAt ? `Last used ${formatRelative(view.lastUsedAt)} by ${view.lastClient ?? 'another app'}` : 'It still asks you here before it changes anything'}
        >
          {view?.on ? <Btn kind="ghost" disabled={busy} onClick={() => void make()}>New Key</Btn> : null}
          <Toggle label="Use it from another app" on={view?.on === true} disabled={busy || view?.available !== true} onChange={(on) => void (on ? make() : off())} />
        </Row>
      </div>
      {setup ? (
        <>
          <div className={p('au-w')}>
            <Pick label="Which app" value={app} options={OUTSIDE_APPS.map((a) => [a, OUTSIDE_APP_LABEL[a]] as const)} onPick={setApp} />
            <span className={p('muted')}>{setup.where}</span>
          </div>
          <pre className={p('na-code')}>{setup.text}</pre>
          <div className={p('row g8')}>
            <small className={p('grow', key ? 'amb' : 'muted')}>{key ? 'The key is shown only now. Copy it before you close this' : `Its key ends in ${view?.hint ?? '…'}. Make a new one to see it again`}</small>
            <Btn onClick={() => void copyText(setup.text).then((ok) => actions.store.toast(ok ? 'info' : 'warn', ok ? 'Copied' : 'Couldn’t copy it. Select it and copy'))}>Copy</Btn>
          </div>
        </>
      ) : null}
    </Dialog>
  );
}
