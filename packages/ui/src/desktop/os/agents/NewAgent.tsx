import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  BOT_TEMPLATES,
  BOT_TEMPLATE_GROUPS,
  DEFAULT_SPENDING_RULES,
  skillLibrary,
  templateAvatar,
  type Bot,
  type BotTemplate,
  type PackImportSummary,
} from '@harness/core';
import { useActions, useAppState } from '../../../state/app.js';
import { BotSigil } from '../../../components/Sigil.js';
import { startIntro } from '../../../lib/chatIntro.js';
import { sameService } from '../../../lib/connector.js';
import { freeName, jobTemplate, starterJob, STARTER_JOBS } from '../../../lib/starterJobs.js';
import { createTemplateRoutine, fromTemplate, templateKinds } from '../../../views/FirstBot.js';
import { AppTile } from '../../AppTile.js';
import { Dialog } from '../../dialog.js';
import { goApp } from '../../goApp.js';
import { useLock } from '../../machine.js';
import { changeModels, modelOf, paysWith, useModels } from '../../models.js';
import { ModelButton } from '../../ModelPicker.js';
import { G, p } from '../../p.js';
import { PinAsk, type PinQuestion } from '../../PinAsk.js';
import { Btn, Pick, Toggle } from '../../parts.js';
import { Checked, useChecked } from './CodeSheet.js';
import { inAstac } from './code.js';
import { accessFrom, briefFrom, draftFrom, EXAMPLES, jobOf, type Draft, type Item } from './draft.js';
import { walletAt } from '../wallet/walletAt.js';
import { closeNewAgent, type NewAgentFrom } from './newAgentAt.js';
import { Looks } from './sheets.js';

const CODE = 'M8.5 7.5L4 12l4.5 4.5M15.5 7.5L20 12l-4.5 4.5';
const LIMITS = [1, 5, 20, 100] as const;

/** The words in one file they pick, or null when they pick none. */
const pickText = (accept: string): Promise<string | null> =>
  new Promise((done) => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept });
    input.onchange = () => void (input.files?.[0]?.text().then(done, () => done(null)) ?? done(null));
    input.oncancel = () => done(null);
    input.click();
  });

/** What was typed and never made. It is still there the next time, for as long as the window is. */
let left = '';

interface Made extends Draft {
  desc: string;
  template: BotTemplate | null;
  jobId: string | null;
  task: string | null;
  apps: string[];
  limit: number;
  model: string;
  /** Its schedule, for a written-up job that has one. */
  scheduled: boolean;
}

/**
 * New Agent: say what it should do, then check what it may do. Nothing exists
 * until the last button.
 */
export function NewAgent({ from }: { from: NewAgentFrom }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const lock = useLock();
  const models = useModels();
  const [desc, setDesc] = useState(from.desc ?? left);
  const [made, setMade] = useState<Made | null>(null);
  const [more, setMore] = useState(false);
  const [code, setCode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [shelf, setShelf] = useState(false);
  const [pin, setPin] = useState<PinQuestion | null>(null);
  const [file, setFile] = useState<{ text: string; says: PackImportSummary } | null>(null);
  const taken = state.bots.filter((b) => !b.archived).map((b) => b.name);
  const nameOf = (kind: string): string => state.catalog.find((e) => e.kind === kind)?.label ?? state.connectors.find((c) => c.kind === kind)?.label ?? kind;
  useEffect(() => void actions.refreshCatalog(), [actions]);

  const check = (words: string, template: BotTemplate | null = null, jobId: string | null = null): void => {
    const d = draftFrom(words, state.connectors.map((c) => nameOf(c.kind)), template ?? undefined);
    const job = jobId ? starterJob(jobId) : undefined;
    setMade({
      ...d,
      avatar: templateAvatar(template?.id) ?? d.avatar,
      name: freeName(job?.name ?? template?.name ?? d.name, taken),
      desc: words.trim(),
      template,
      jobId,
      task: job?.firstTask ?? null,
      apps: state.connectors.filter((c) => (template ? templateKinds(template).some((k) => sameService(c.kind, k)) : words.toLowerCase().includes(nameOf(c.kind).toLowerCase()))).map((c) => c.id),
      limit: DEFAULT_SPENDING_RULES.perPaymentUsd,
      model: '',
      scheduled: false,
    });
  };
  const start = (t: BotTemplate, jobId: string | null = null): void => check(t.blurb, t, jobId);
  useEffect(() => {
    const job = from.job ? starterJob(from.job) : undefined;
    const t = job ? jobTemplate(job) : BOT_TEMPLATES.find((x) => x.id === from.template);
    if (t) start(t, job?.id ?? null);
    else if (from.template === '') setShelf(true);
    else if ((from.desc ?? '').trim().length > 3) check(from.desc!);
    // Once, for what it was opened with.
  }, []);

  const set = (patch: Partial<Made>): void => setMade((m) => (m ? { ...m, ...patch } : m));
  const access = useMemo(() => (made ? accessFrom(made.items) : null), [made]);
  const program = useMemo(() => (made && access ? inAstac({ name: made.name.trim() || 'Helper', access }, made.scheduled && made.template?.schedule ? { scheduleCron: made.template.schedule.cron } : null) : ''), [made, access]);
  const said = useChecked(code ? program : null);

  const finish = async (typed?: string): Promise<void> => {
    if (!made || !access) return;
    const t = made.template;
    const base = t ? fromTemplate(t, state.skills, state.connectors) : null;
    const skillIds = [...(base?.skillIds ?? [])];
    for (const slug of base?.librarySlugs ?? []) {
      const skill = await actions.addSkillFromLibrary(slug);
      if (skill) skillIds.push(skill.id);
    }
    const bot = await actions.createBot(
      {
        name: made.name.trim(),
        role: t?.role ?? jobOf(made.desc).slice(0, 200),
        systemPrompt: t?.systemPrompt ?? briefFrom(made.desc, made.items),
        approvalPolicy: t?.approvalPolicy ?? 'ask_on_write',
        avatar: made.avatar,
        ...(skillIds.length > 0 ? { skillIds } : {}),
        ...(made.apps.length > 0 ? { connectorIds: made.apps } : {}),
      },
      { open: false },
    );
    if (!bot) return;
    await actions.updateBot(bot.id, { access });
    if (made.model) await changeModels(actions, 'models.set', { botId: bot.id, model: made.model });
    if (access.money === 'ask') await wallet(bot, made.limit, typed);
    if (made.scheduled && t?.schedule) await createTemplateRoutine(actions, bot, t.schedule);
    if (made.jobId) startIntro(bot.id, made.jobId, bot.name);
    left = '';
    closeNewAgent();
    if (made.task) await actions.openBotWith(bot.id, made.task);
    else await actions.openBot(bot.id);
    actions.store.toast('info', `${bot.name} is ready. Give it its first job`);
  };
  /** Its own wallet and the most it may pay. Without payments on this computer the agent still exists, and says so on its page. */
  const wallet = async (bot: Bot, most: number, typed?: string): Promise<void> => {
    try {
      await actions.transport.request('wallet.create', { botId: bot.id });
      if (most !== DEFAULT_SPENDING_RULES.perPaymentUsd) await actions.transport.request('wallet.setRules', { botId: bot.id, rules: { ...DEFAULT_SPENDING_RULES, perPaymentUsd: most, dailyUsd: Math.max(DEFAULT_SPENDING_RULES.dailyUsd, most * 5) }, ...(typed ? { pin: typed } : {}) });
    } catch (err) {
      actions.store.toast('warn', `${bot.name} can’t pay yet. ${err instanceof Error ? err.message : String(err)}`, { label: 'Open Wallet', run: () => walletAt.open({ botId: bot.id }) });
    }
  };
  const make = (): void => {
    if (!made || busy) return;
    if (taken.some((n) => n.trim().toLowerCase() === made.name.trim().toLowerCase())) return actions.store.toast('info', `There’s already an agent called ${made.name.trim()}`);
    const go = async (typed?: string): Promise<void> => {
      setBusy(true);
      try {
        await finish(typed);
      } finally {
        setBusy(false);
      }
    };
    if (made.money && lock?.hasPin && made.limit > DEFAULT_SPENDING_RULES.perPaymentUsd) setPin({ icon: <BotSigil id="new" name={made.name} avatar={made.avatar} size={44} />, title: `Let ${made.name} Pay`, sub: `Up to $${made.limit} at a time. Someone new still asks`, run: go });
    else void go();
  };

  const bring = async (): Promise<void> => {
    const text = await pickText('.json,application/json');
    if (text === null) return;
    const r = await actions.previewPack(text);
    if (r.ok) setFile({ text, says: r.summary });
    else actions.store.toast('warn', r.problem);
  };

  if (file) return <FromFile text={file.text} says={file.says} onBack={() => setFile(null)} />;

  if (!made)
    return (
      <Dialog
        title="New Agent"
        sub="Say what it should do, in your own words"
        label="New agent"
        className={p('na-dg')}
        onClose={closeNewAgent}
        foot={
          <>
            <Btn kind="ghost" onClick={() => void bring()}>
              <G i="folder" s={14} />
              <span>Bring From a File</span>
            </Btn>
            <span className={p('grow')} />
            <Btn kind="ghost" onClick={closeNewAgent}>
              Cancel
            </Btn>
            <Btn kind="white" disabled={desc.trim().length < 4} onClick={() => check(desc)}>
              Next
            </Btn>
          </>
        }
      >
        <label className={p('na-desc')}>
          <textarea
            id="na-desc"
            rows={3}
            placeholder="For example: pay invoices under $200 that arrive in Mail"
            aria-label="What should the agent do"
            value={desc}
            onChange={(e) => setDesc((left = e.target.value))}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.shiftKey || desc.trim().length < 4) return;
              e.preventDefault();
              check(desc);
            }}
          />
        </label>
        <div className={p('na-exs')}>
          <small className={p('muted')}>Or start from one of these</small>
          {EXAMPLES.map((x) => (
            <button
              key={x}
              type="button"
              className={p('na-exr')}
              onClick={() => {
                setDesc((left = x));
                check(x);
              }}
            >
              <span className={p('grow')}>{x}</span>
              <G i="chev_r" s={14} />
            </button>
          ))}
          <button type="button" className={p('na-exr')} aria-expanded={shelf} onClick={() => setShelf(!shelf)}>
            <span className={p('grow')}>A job that’s already written up</span>
            <G i={shelf ? 'chevd2' : 'chev_r'} s={14} />
          </button>
        </div>
        {shelf ? <Shelf onJob={(id) => start(jobTemplate(starterJob(id)!), id)} onPick={(t) => start(t)} /> : null}
      </Dialog>
    );

  const of = (g: Item['g']): Item[] => made.items.filter((i) => i.g === g);
  const flip = (k: string): void => set({ items: made.items.map((i) => (i.k === k ? { ...i, on: !i.on } : i)) });
  const line = (i: Item): JSX.Element => (
    <div key={i.k} className={p('na-it', !i.on && 'off')}>
      <span className={p('grow')}>{i.k === 'pay' && lock?.hasPin ? `${i.t}, with your PIN` : i.t}</span>
      {i.lock ? (
        <span className={p('na-lock')} title="This always asks. It can’t be turned off">
          <G i="lock" s={12} />
          Always
        </span>
      ) : (
        <Toggle on={i.on} label={i.t} onChange={() => flip(i.k)} />
      )}
    </div>
  );
  const own = of('own');
  const schedule = made.template?.schedule;
  const knows = made.template ? skillLibrary([]).filter((s) => made.template!.skillSlugs.includes(s.slug)).map((s) => s.title) : [];
  const apps = [...state.connectors].sort((a, b) => Number(made.apps.includes(b.id)) - Number(made.apps.includes(a.id)));
  const shown = more ? apps : apps.slice(0, Math.max(5, made.apps.length));
  const missing = made.template ? templateKinds(made.template).filter((k) => !state.connectors.some((c) => sameService(c.kind, k))) : [];
  return (
    <>
      <Dialog
        title="Check What It May Do"
        sub="Nothing exists until you make it. You can change all of this later"
        label="New agent"
        className={p('na-dg still')}
        onClose={closeNewAgent}
        foot={
          <>
            <Btn kind="ghost" onClick={() => setCode(!code)}>
              <G d={CODE} s={14} />
              <span>{code ? 'Hide the Code' : 'See the Code'}</span>
            </Btn>
            <span className={p('grow')} />
            <Btn kind="ghost" onClick={() => setMade(null)}>
              Back
            </Btn>
            <Btn kind="white" disabled={busy || !made.name.trim()} onClick={make}>
              <span>{busy ? 'Making It…' : `Make ${made.name.trim() || 'Agent'}`}</span>
            </Btn>
          </>
        }
      >
        <div className={p('na-top')}>
          <span id="na-av">
            <BotSigil id="new" name={made.name || 'Helper'} avatar={made.avatar} size={64} />
          </span>
          <div className={p('grow')}>
            <input id="na-name" value={made.name} maxLength={24} aria-label="Agent name" placeholder="Name" autoComplete="off" spellCheck={false} onChange={(e) => set({ name: e.target.value.replace(/[^\p{L}\p{N}_ ’'-]/gu, '') })} />
            <button
              type="button"
              className={p('na-job')}
              title="Change what it does"
              onClick={() => {
                setDesc((left = made.desc));
                setMade(null);
              }}
            >
              <span>{made.desc}</span>
              <G i="edit" s={13} />
            </button>
          </div>
        </div>
        <Looks value={made.avatar} onChange={(v) => set({ avatar: v ?? draftFrom(made.desc).avatar })} />
        <div className={p('na-tb')}>
          {made.trade ? (
            <Part title="Its plan">
              <div className={p('na-pl')}>
                <span className={p('grow')}>Watches prices and writes up what it would do. Trading needs an account in Markets first</span>
                <Btn onClick={() => (closeNewAgent(), goApp('markets'))}>Open Markets</Btn>
              </div>
            </Part>
          ) : null}
          {of('read').length > 0 ? <Part title="Can read">{of('read').map(line)}</Part> : null}
          {own.length > 0 || schedule ? (
            <Part title="On its own">
              {own.map(line)}
              {schedule ? (
                <div className={p('na-it', !made.scheduled && 'off')}>
                  <span className={p('grow')}>
                    {schedule.name}, {schedule.label.charAt(0).toLowerCase() + schedule.label.slice(1)}
                  </span>
                  <Toggle on={made.scheduled} label={schedule.name} onChange={(scheduled) => set({ scheduled })} />
                </div>
              ) : null}
            </Part>
          ) : null}
          {of('ask').length > 0 ? <Part title="Asks you first">{of('ask').map(line)}</Part> : null}
          <Part title="Never">
            <div className={p('na-nv')}>
              {of('never').map((i) => (
                <span key={i.k}>
                  <G i="x" s={12} />
                  {i.t}
                </span>
              ))}
            </div>
          </Part>
          {knows.length > 0 ? (
            <Part title="Knows">
              <div className={p('na-nv')}>
                {knows.map((k) => (
                  <span key={k}>
                    <G i="check" s={12} />
                    {k}
                  </span>
                ))}
              </div>
            </Part>
          ) : null}
          {apps.length > 0 || missing.length > 0 ? (
            <Part title="Apps">
              <div className={p('ap-chips')}>
                {shown.map((c) => {
                  const on = made.apps.includes(c.id);
                  return (
                    <button key={c.id} type="button" className={p(on && 'on')} aria-pressed={on} onClick={() => set({ apps: on ? made.apps.filter((x) => x !== c.id) : [...made.apps, c.id] })}>
                      <AppTile kind={c.kind} size={20} />
                      <span>{nameOf(c.kind)}</span>
                    </button>
                  );
                })}
                {apps.length > shown.length ? (
                  <button type="button" className={p('na-mo')} onClick={() => setMore(true)}>
                    {apps.length - shown.length} More
                  </button>
                ) : null}
              </div>
              {missing.length > 0 ? <small className={p('muted')}>Works best with {missing.slice(0, 3).map(nameOf).join(', ')}. Add {missing.length === 1 ? 'it' : 'them'} in the Store any time</small> : null}
            </Part>
          ) : null}
          {made.money ? (
            <Part title="Spending">
              <div className={p('na-it')}>
                <span className={p('grow')}>The most in one payment</span>
                <Pick label="The most in one payment" value={String(made.limit)} options={LIMITS.map((n) => [String(n), `$${n}`] as const)} onPick={(v) => set({ limit: Number(v) })} />
              </div>
            </Part>
          ) : null}
          <Part title="Model">
            <div className={p('na-md na-mfld')}>
              <ModelButton value={made.model} onPick={(model) => set({ model })} kind="na-mp" />
              {models ? <small className={p('muted')}>{paysWith(modelOf(models, made.model || models.default))}</small> : null}
            </div>
          </Part>
        </div>
        {code ? (
          <>
            <pre className={p('na-code')}>{program}</pre>
            <Checked said={said} />
          </>
        ) : null}
      </Dialog>
      {pin ? <PinAsk ask={pin} onClose={() => setPin(null)} /> : null}
    </>
  );
}

const Part = ({ title, children }: { title: string; children: ReactNode }): JSX.Element => (
  <div className={p('na-r')}>
    <span className={p('na-rl')}>{title}</span>
    <div className={p('na-rc')}>{children}</div>
  </div>
);

/** Jobs that come with their own method, by kind of work. */
function Shelf({ onJob, onPick }: { onJob: (id: string) => void; onPick: (t: BotTemplate) => void }): JSX.Element {
  const [group, setGroup] = useState<string>('start');
  const rows = group === 'start' ? STARTER_JOBS.map((j) => ({ id: j.id, name: j.ask, note: j.blurb, go: () => onJob(j.id) })) : BOT_TEMPLATES.filter((t) => t.group === group).map((t) => ({ id: t.id, name: t.name, note: t.blurb, go: () => onPick(t) }));
  return (
    <div className={p('na-exs')}>
      <div className={p('row g8')}>
        <small className={p('muted grow')}>Each one brings its own instructions and skills</small>
        <Pick label="Kind of work" value={group} options={[['start', 'Good First Jobs'], ...BOT_TEMPLATE_GROUPS.map((g) => [g.id as string, g.title] as const)]} onPick={setGroup} />
      </div>
      {rows.map((r) => (
        <button key={r.id} type="button" className={`${p('na-exr')} os-job`} onClick={r.go}>
          <span className={p('two grow')}>
            <span>{r.name}</span>
            <small className={p('muted')}>{r.note}</small>
          </span>
          <G i="chev_r" s={14} />
        </button>
      ))}
    </div>
  );
}

/** Agents somebody saved to a file: what would happen, and each choice, before any of it does. */
function FromFile({ text, says, onBack }: { text: string; says: PackImportSummary; onBack: () => void }): JSX.Element {
  const actions = useActions();
  const [yes, setYes] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const adds = says.entries.filter((e) => e.action === 'add' || e.action === 'update');
  const skipped = says.entries.filter((e) => e.action === 'skipped');
  const notes = [...says.needs.map((n) => n.line), ...(says.repoBots.length > 0 ? [`Pick a repository for ${says.repoBots.join(', ')}`] : []), ...(says.switchedOff.length > 0 ? [`Arrives switched off: ${says.switchedOff.join(', ')}`] : []), ...(says.missingSkills.length > 0 ? [`Not in the file: ${says.missingSkills.join(', ')}`] : []), ...skipped.map((s) => `${s.name}: ${s.detail ?? 'can’t be used here'}`)];
  const bring = async (): Promise<void> => {
    setBusy(true);
    const done = await actions.importPack(text, [...yes]);
    setBusy(false);
    if (!done) return;
    closeNewAgent();
    actions.setView({ kind: 'agents' });
    actions.store.toast('info', `Added from ${says.source.name}`);
  };
  return (
    <Dialog
      title="Bring From a File"
      sub={`${says.source.name}${says.source.exportedBy ? `, saved by ${says.source.exportedBy}` : ''}. Nothing changes until you add it`}
      className={p('na-dg')}
      onClose={closeNewAgent}
      foot={
        <>
          <span className={p('grow')} />
          <Btn kind="ghost" onClick={onBack}>
            Back
          </Btn>
          <Btn kind="white" disabled={busy || (adds.length === 0 && yes.size === 0)} onClick={() => void bring()}>
            {busy ? 'Adding…' : adds.length + yes.size === 0 ? 'Nothing to Add' : 'Add Them'}
          </Btn>
        </>
      }
    >
      <div className={p('na-tb')}>
        {adds.length > 0 ? (
          <Part title="Adds">
            {adds.map((e) => (
              <div key={`${e.kind}:${e.itemId}`} className={p('na-it')}>
                <span className={p('two grow')}>
                  <span>{e.name}</span>
                  <small className={p('muted')}>{e.detail ?? (e.action === 'update' ? 'Changes the one here' : { bot: 'Agent', skill: 'Skill', routine: 'Automation', connector: 'App', knowledge: 'Knowledge' }[e.kind as string] ?? 'New')}</small>
                </span>
              </div>
            ))}
          </Part>
        ) : (
          <p className={p('muted')}>Everything in this file is already here.</p>
        )}
        {says.suggestions.length > 0 ? (
          <Part title="Up to you">
            {says.suggestions.map((s) => (
              <div key={s.id} className={p('na-it', !yes.has(s.id) && 'off')}>
                <span className={p('grow')}>{s.message}</span>
                <Toggle
                  on={yes.has(s.id)}
                  label={s.message}
                  onChange={(on) => {
                    const next = new Set(yes);
                    if (on) next.add(s.id);
                    else next.delete(s.id);
                    setYes(next);
                  }}
                />
              </div>
            ))}
          </Part>
        ) : null}
        {notes.length > 0 ? (
          <Part title="Good to know">
            {notes.map((n) => (
              <div key={n} className={p('na-it')}>
                <span className={p('grow muted')}>{n}</span>
              </div>
            ))}
          </Part>
        ) : null}
      </div>
    </Dialog>
  );
}
