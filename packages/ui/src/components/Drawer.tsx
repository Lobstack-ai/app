import { TastePanel } from './TastePanel.js';
import { BotScorecard } from './Scorecard.js';
import { BotPerformance } from './Performance.js';
import { BotImprovements } from './Improvements.js';
import { BotAutonomy, useAutonomy } from './Autonomy.js';
import { ApprovalRulesEditor } from './ApprovalRules.js';
import { ConnectorTools } from './ConnectorTools.js';
import { useRuleServers } from '../lib/ruleServers.js';
import { LearningIntro } from './LearningIntro.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  Bot,
  Channel,
  Connector,
  ConnectorCatalogEntry,
  Id,
  Routine,
} from '@harness/core';
import { CONNECTOR_BLOCKER_LABELS, formatUsd } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { botById, botsUsingConnector, presenceFor, type BotFocus } from '../state/store.js';
import { displayChannelName } from '../lib/channel.js';
import {
  cronFromDraft,
  cronToEnglish,
  describeWhen,
  draftFromCron,
  EMPTY_SCHEDULE,
  isValidCron,
  type ScheduleDraft,
  localTimeZone,
} from '../lib/cron.js';
import { formatRelative, parseJsonObject } from '../lib/format.js';
import { botPatch } from '../lib/botPatch.js';
import { dropNote, readNotes, togglePin } from '../lib/notes.js';
import { readConnector, toolLabel } from '../lib/connector.js';
import { APPROVAL_POLICIES } from '../lib/policy.js';
import { Confirm } from './Menu.js';
import { ScheduleBuilder } from './ScheduleBuilder.js';
import { SharedLine } from './SharedLine.js';
import { ArrowOut, Cross, Pencil, Play, Refresh, Spinner } from './Icon.js';
import { canvasState } from '../lib/canvasState.js';
import { AvatarPicker } from './AvatarPicker.js';
import { RepoAdd } from './RepoPanel.js';
import { Select } from './Select.js';
import { NumberField } from './NumberField.js';
import { BotSigil } from './Sigil.js';
import { ReadinessList } from './Readiness.js';
import { ConnectorTile } from './ConnectorIcon.js';
import { BotTables } from './TableAccess.js';
import { BillToSuggestions } from './BillTo.js';
import './drawer.css';
import { BotBrowserSignIn, ConnectorSignIn, signsInDirectly, useSignInAvailable } from './ConnectorSignIn.js';
import { SkillPicker } from './SkillPicker.js';
import { BotWallet } from './BotWallet.js';
import { AgentKeys } from '../views/Credentials.js';
import { Collapsible } from './Collapsible.js';
import { usePresence, scrollMotion } from '../lib/presence.js';
import { Tooltip } from './Tooltip.js';
import { engineHasEffort } from './EffortPicker.js';
import { DEFAULT_EFFORT, EFFORT_LABEL, EFFORTS, type Effort } from '@harness/core';
import {
  applyPreset,
  effectiveConstraints,
  isAllowed,
  presetOf,
  presetSupport,
  type RoutingPreset,
} from '@harness/core';
import { PresetPicker, RoutingLimits } from './RoutingControls.js';


/** Why the Light and Heavy model controls are disabled. Shown in a Tooltip, and in each control's name. */
export const TIER_NOT_ACTIVE =
  'Not used on this engine: it answers with the Main model for the whole conversation. This setting is kept for an engine that takes one per message.';

function Section({
  title,
  id,
  children,
}: {
  title: string;
  id?: string;
  children: React.ReactNode;
}): JSX.Element {
  return (
    <section className="drawer__section" id={id}>
      <h3 className="sect-title">{title}</h3>
      {children}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Bot profile                                                         */
/* ------------------------------------------------------------------ */

/**
 * What the bot has written down about working with you.
 *
 * A list by default and a textarea on request, rather than a textarea only.
 * The list is the honest view of the thing: each line here is a standing
 * instruction the model is handed on every turn, and most of them were written
 * by the bot itself with `remember` rather than by the person reading them. Out
 * of a single blob you cannot see how many there are, and you cannot strike one
 * out without selecting exactly the right run of characters.
 *
 * The textarea stays, because nothing else can add a line or fix a typo, and
 * because the underlying field really is Markdown and pretending otherwise
 * would lose a heading somebody wrote.
 */
function Notes({
  value,
  onChange,
}: {
  value: string;
  onChange: (next: string) => void;
}): JSX.Element {
  const [asText, setAsText] = useState(false);
  const notes = useMemo(() => readNotes(value), [value]);

  return (
    <>
      {asText ? (
        <textarea
          className="field"
          rows={8}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : notes.length === 0 ? (
        <p className="hint">
          Nothing yet. The agent writes a line here whenever it uses its <code>remember</code> tool —
          when you correct it, or tell it how you want something done.
        </p>
      ) : (
        <ul className="notes">
          {notes.map((n) => (
            <li key={n.line} className={`note${n.pinned ? ' note--pinned' : ''}`}>
              <span className="note__text">{n.text}</span>
              <button
                type="button"
                className="note__pin"
                aria-pressed={n.pinned}
                title={
                  n.pinned
                    ? 'Pinned: always sent, whatever the memory budget cuts. Click to unpin.'
                    : 'Pin: always send this, whatever the memory budget cuts.'
                }
                onClick={() => onChange(togglePin(value, n.line))}
              >
                {n.pinned ? 'Pinned' : 'Pin'}
              </button>
              <button
                type="button"
                className="note__drop"
                title="Forget this"
                aria-label={`Forget: ${n.text}`}
                onClick={() => onChange(dropNote(value, n.line))}
              >
                <Cross size={11} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="row-gap">
        <button type="button" className="btn" onClick={() => setAsText(!asText)}>
          {asText ? 'Done' : notes.length === 0 ? 'Write one' : 'Edit as text'}
        </button>
      </div>
      <p className="hint">
        {notes.length === 0
          ? 'You can write here too. Anything on this list is treated as a standing instruction.'
          : `${notes.length} ${notes.length === 1 ? 'line' : 'lines'}, read as standing instructions on every turn. Removing one takes effect when you save, and the agent is not told that it forgot.`}
      </p>
    </>
  );
}

/**
 * "What memory would be sent right now", exactly.
 *
 * The same product rule as the approval card showing the exact call: a bot's
 * notes and the workspace's knowledge are trimmed to a budget before every
 * turn, and the person should be able to see the result rather than infer it.
 * The daemon renders it with the function that builds the real prompt.
 */
function MemoryPreview({ botId }: { botId: Id }): JSX.Element {
  const actions = useActions();
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof actions.memoryPreview>>>(null);
  const [loading, setLoading] = useState(false);

  const load = async (): Promise<void> => {
    setLoading(true);
    setPreview(await actions.memoryPreview(botId));
    setLoading(false);
  };

  return (
    <div className="memory-preview">
      <div className="row-gap">
        <button
          type="button"
          className="btn"
          disabled={loading}
          onClick={() => (preview ? setPreview(null) : void load())}
        >
          {loading ? <Spinner /> : null}
          {preview ? 'Hide what is sent' : 'Show what would be sent'}
        </button>
      </div>
      {preview ? (
        <>
          <p className="hint">
            {preview.omitted.notes > 0
              ? `Trimmed to fit: ${preview.omitted.notes} ${preview.omitted.notes === 1 ? 'note' : 'notes'} (${preview.omitted.chars.toLocaleString()} characters) left out. ` +
                `${preview.keptChars.toLocaleString()} of ${preview.totalChars.toLocaleString()} characters sent; the budget is ${preview.budgetChars.toLocaleString()}. Pinned notes are always kept.`
              : `All of it: ${preview.totalChars.toLocaleString()} characters, within the ${preview.budgetChars.toLocaleString()}-character budget.`}{' '}
            This is what is saved; unsaved edits are not in it.
          </p>
          {preview.text ? (
            <pre className="memory-preview__text">{preview.text}</pre>
          ) : (
            <p className="hint">No memory is sent: there are no notes and no workspace knowledge.</p>
          )}
        </>
      ) : null}
    </div>
  );
}

function BotEditor({ bot, focus }: { bot: Bot; focus?: BotFocus }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [draft, setDraft] = useState<Bot>(bot);
  const [picking, setPicking] = useState(false);
  const presence = presenceFor(state, bot.id);
  const budget = useRef<HTMLInputElement>(null);

  /*
   * The model list, shaped for the dropdown once rather than three times.
   *
   * The second line is the tier and the input rate, because the hint under
   * these fields says this is the setting that decides the bill and then makes
   * you go somewhere else to find out by how much. Ten times is the gap
   * between tiers; showing the number is cheaper than describing it.
   */
  const tiersLive = engineHasEffort(state.engine);
  /*
   * Routing (modelRouting.ts): the limits this agent runs under -- the
   * workspace's, tightened by its own -- and the preset they allow.
   */
  const limits = effectiveConstraints(state.workspace?.modelRouting ?? null, draft.routing?.constraints ?? null);
  const support = presetSupport(state.engine, state.models);
  const preset = presetOf(draft.modelPolicy, draft.routing);
  const allowedHere = useMemo(
    () => state.models.filter((m) => (m.router ? support.cheapest.ok : isAllowed(m.id, limits))),
    [state.models, limits, support.cheapest.ok],
  );
  const routerName = state.models.find((m) => m.router)?.name ?? 'the router';
  const pickPreset = (p: RoutingPreset, model?: string): void =>
    patch({
      modelPolicy: applyPreset(p, draft.modelPolicy, state.engine, state.models, limits, model),
      routing: { preset: p, ...(draft.routing?.constraints ? { constraints: draft.routing.constraints } : {}) },
    });
  /* An edit under Advanced: the preset follows what Main now is. */
  const editPolicy = (modelPolicy: Bot['modelPolicy']): void =>
    patch({
      modelPolicy,
      routing: {
        preset: presetOf(modelPolicy, null),
        ...(draft.routing?.constraints ? { constraints: draft.routing.constraints } : {}),
      },
    });
  const modelOptions = useMemo(
    () =>
      allowedHere.map((m) => ({
        value: m.id,
        label: m.name,
        // A router has no price of its own; its cost is wherever it lands.
        // `$0.00 per M in` is what the shared shape would print, and free is
        // the one thing it is not.
        note: m.router ? 'picks the cheapest model that fits each message' : `${m.tier} · $${m.inputUsdPerMTok.toFixed(2)} per M in`,
      })),
    [allowedHere],
  );

  useEffect(() => setDraft(bot), [bot]);

  /* What a rule can be about: the connectors ticked in this draft, and the built-in browser. */
  const autonomy = useAutonomy(bot.id);
  const ruleServers = useRuleServers(draft);

  /*
   * Opened from the spend view pointing at the budget: scroll to it and select
   * what is there, so the number can be replaced by typing. Arriving at the
   * top of a long editor and being left to find the field is what makes a
   * "click here to fix it" link feel like a lie.
   */
  useEffect(() => {
    if (!focus) return;
    if (focus === 'budget') {
      const el = budget.current;
      if (!el) return;
      el.scrollIntoView({ block: 'center' });
      el.focus();
      el.select();
      return;
    }
    // A readiness fix: land on the section, with its first control focused.
    const section = document.getElementById(`bot-${focus}`);
    if (!section) return;
    section.scrollIntoView({ block: 'start' });
    section.querySelector<HTMLElement>('button, input, textarea')?.focus();
  }, [focus, bot.id]);

  const dirty = JSON.stringify(draft) !== JSON.stringify(bot);
  const patch = (p: Partial<Bot>): void => setDraft((d) => ({ ...d, ...p }));

  const save = (): void => {
    void actions.updateBot(bot.id, botPatch(draft));
  };

  return (
    <>
      {/* First, because "it doesn't work" should never be something a person
          has to discover by asking the bot to do a thing and watching it fail. */}
      <div className="drawer__section drawer__section--ready">
        <ReadinessList bot={bot} />
      </div>

      <Section title="Identity">
        {/* The face is a button: it opens the pictures, and the choice is part
            of the draft, so it saves and reverts with everything else. */}
        <div className="stack">
          <span className="label">Name</span>
          <span className="identity">
            <button
              type="button"
              className={`identity__face${picking ? ' is-open' : ''}`}
              onClick={() => setPicking((v) => !v)}
              aria-expanded={picking}
              title="Change picture"
            >
              <BotSigil id={bot.id} name={draft.name} size={40} avatar={draft.avatar} />
              <span className="identity__edit" aria-hidden="true">
                <Pencil size={10} />
              </span>
            </button>
            <input
              className="field identity__name"
              value={draft.name}
              aria-label="Name"
              onChange={(e) => patch({ name: e.target.value })}
            />
          </span>
        </div>
        {picking ? (
          <AvatarPicker
            botId={bot.id}
            name={draft.name}
            value={draft.avatar}
            onChange={(avatar) => patch({ avatar })}
          />
        ) : null}
        <label className="stack">
          <span className="label">Role</span>
          <input
            className="field"
            value={draft.role}
            placeholder="handles inbound support triage"
            onChange={(e) => patch({ role: e.target.value })}
          />
        </label>
      </Section>

      {/*
        Training: the three things that persist between conversations.

        They were three unrelated form sections -- "Instructions", "Memory" and
        "Skills", the last of them below Connectors -- and nothing on the screen
        said they were the same activity or that they are concatenated into one
        prompt in a fixed order. A user who wanted to teach a bot how they like
        the job done had no surface to do it at; they had a settings form. The
        heading, the lede and the order of the blocks below all match
        `composeSystemPrompt`, so what is on screen is what the bot is sent.
      */}
      <Section title="Training">
        <p className="drawer__prose">
          Everything here is read at the start of every conversation, in this order: your
          instructions, its skills, then what it has learned. It shapes how this agent works — it
          does not train a model. Nothing here changes what the model knows in general, and none
          of it leaves your machine except as part of a request.
        </p>

        <h4 className="sub-title">Standing instructions</h4>
        <textarea
          className="field"
          rows={8}
          value={draft.systemPrompt}
          onChange={(e) => patch({ systemPrompt: e.target.value })}
        />
        <p className="hint">
          The brief. What this agent does, what it does not do, and when it should come back to you
          rather than decide alone.
        </p>

        <h4 className="sub-title">Skills</h4>
        <SkillPicker selected={draft.skillIds} onChange={(skillIds) => patch({ skillIds })} />

        <h4 className="sub-title">What it has learned</h4>
        <Notes value={draft.profileMd} onChange={(profileMd) => patch({ profileMd })} />
        <MemoryPreview botId={bot.id} />
      </Section>

      {/* Bots that learn (Labs, on by default), in the order a person acts on
          it: what is waiting for a decision, what the bot may do without asking,
          how it is doing, then its switches and budget (saved with this profile;
          Keep, Reject and Revoke act at once). docs/specs/trust-ux.md. */}
      {state.workspace?.labsLearning !== false ? (
        <Section title="Learning" id="bot-learning">
          <LearningIntro who={bot.name} />
          <BotImprovements botId={bot.id} who={bot.name} />
          <BotAutonomy botId={bot.id} who={bot.name} />

          <h4 className="sub-title">How it’s doing</h4>
          <p className="drawer__prose">The last 30 days, from the runs {bot.name} finished.</p>
          <BotScorecard botId={bot.id} who={bot.name} />

          <h4 className="sub-title">Settings</h4>
          <label className="check check--wide">
            <input
              type="checkbox"
              checked={draft.learningEnabled !== false}
              onChange={(e) => patch({ learningEnabled: e.target.checked })}
            />
            <span className="check__label">Suggest what to remember after work</span>
          </label>
          {state.workspace?.labsLearningAutonomy !== false ? (
            <label className="check check--wide">
              <input
                type="checkbox"
                checked={draft.autonomyEnabled !== false}
                onChange={(e) => patch({ autonomyEnabled: e.target.checked })}
              />
              <span className="check__label">Offer to stop asking for things it has done right many times</span>
            </label>
          ) : null}
          <label className="stack">
            <span className="label">Daily learning budget (USD)</span>
            <NumberField
              value={draft.learningBudgetUsd ?? 0.05}
              min={0}
              max={5}
              step={0.01}
              unit="$"
              ariaLabel="Daily learning budget in US dollars"
              onChange={(learningBudgetUsd) => patch({ learningBudgetUsd })}
            />
          </label>
          <p className="hint">
            Suggestions and the short record of each finished job use {bot.name}’s light model. It stops for the day at
            this amount. 0 turns it off. These three save with Save changes.
          </p>
        </Section>
      ) : null}

      {/* Performance (core/src/metrics.ts): what its runs cost, how you answered it, what stopped it. Read-only. */}
      <Section title="Performance" id="bot-performance">
        <BotPerformance botId={bot.id} who={bot.name} land={focus === 'performance'} />
      </Section>

      <Section title="Taste" id="bot-taste">
        <p className="drawer__prose">
          How you like {bot.name}’s work, noticed from your edits, corrections and thumbs. A preference you keep is read
          before everything {bot.name} makes.
        </p>
        <TastePanel botId={bot.id} who={bot.name} />
      </Section>

      <Section title="Approvals" id="bot-approvals">
        <h4 className="sub-title">Preset</h4>
        <div className="radios" role="radiogroup" aria-label="Approval policy">
          {APPROVAL_POLICIES.map((p) => (
            <label key={p.value} className={`radio${draft.approvalPolicy === p.value ? ' is-on' : ''}`}>
              <input
                type="radio"
                name={`policy-${bot.id}`}
                checked={draft.approvalPolicy === p.value}
                onChange={() => patch({ approvalPolicy: p.value })}
              />
              <span className="radio__main">
                <span className="radio__label">{p.label}</span>
                <span className="radio__blurb">{p.blurb}</span>
              </span>
            </label>
          ))}
        </div>

        <h4 className="sub-title">Rules</h4>
        <p className="drawer__prose">
          Checked from the top before the preset. The first rule that fits a call decides it. Payments, posting in public,
          your computer, setup, triggers and your memory always ask first, whatever a rule says.
        </p>
        <ApprovalRulesEditor
          rules={draft.approvalRules ?? []}
          onChange={(approvalRules) => patch({ approvalRules })}
          policy={draft.approvalPolicy}
          who={bot.name}
          servers={ruleServers}
          grants={autonomy.list?.live ?? null}
          onRevokeGrant={async (grantId) => {
            await actions.ask('autonomy.revoke', { grantId });
            autonomy.reload();
          }}
        />
      </Section>

      <Section title="Model" id="bot-model">
        {/*
          Three plain choices first (modelRouting.ts). Each is written into the
          model policy below, which is what a run reads, so the thinking dial
          and the side calls keep working exactly as before.
        */}
        <PresetPicker
          value={preset}
          support={support}
          models={allowedHere}
          limits={limits}
          chosen={draft.modelPolicy.primary}
          onPick={pickPreset}
        />
        {tiersLive ? (
          <>
            <label className="stack">
              <span className="label">Thinking by default</span>
              <Select<Effort>
                value={draft.thinkingDefault ?? DEFAULT_EFFORT}
                onChange={(thinkingDefault) => patch({ thinkingDefault })}
                options={EFFORTS.map((e) => ({ value: e, label: EFFORT_LABEL[e] }))}
                ariaLabel="Thinking by default"
              />
            </label>
            <p className="hint">
              Quick runs on the Fast model, Deliberate on Main, Deep on Thorough. Pick one for a single message beside
              the message box; this sets where each conversation starts.
            </p>
          </>
        ) : (
          <p className="hint">
            Every run uses the Main model: this engine takes one model per conversation, so Fast, Thorough and the
            thinking dial are not used here.
          </p>
        )}
        <Collapsible
          level="h3"
          label="Advanced"
          summary="Main, Fast and Thorough models"
          className="collapse--sub routing__advanced"
        >
          {/* Stacked, not paired. Side by side in a 400px drawer each trigger is
              about 170px, which closes "GPT-5.6 Luna" to "GPT-5…" -- a control
              whose whole job is to say which model is selected. */}
          <div className="stack-fields">
            <label className="stack">
              <span className="label">Main · for Deliberate</span>
              <Select<string>
                value={draft.modelPolicy.primary}
                onChange={(primary) => editPolicy({ ...draft.modelPolicy, primary })}
                options={modelOptions}
                ariaLabel="Main model, used by Deliberate"
              />
            </label>
            {/*
              Fast and Thorough are what the thinking dial reaches for: Quick
              runs on Fast, Deep on Thorough (effort.ts). On Copilot there is no
              dial -- one model per conversation -- so there they are shown and
              cannot be changed, and say why, rather than look like they do
              something.
            */}
            <Tooltip tip={tiersLive ? 'Used when you pick Quick for a message' : TIER_NOT_ACTIVE}>
              <label className="stack">
                <span className="label">Fast · for Quick</span>
                <Select<string>
                  value={draft.modelPolicy.light}
                  onChange={(light) => editPolicy({ ...draft.modelPolicy, light })}
                  options={modelOptions}
                  disabled={!tiersLive}
                  ariaLabel={tiersLive ? 'Fast model, used by Quick' : `Fast model: ${TIER_NOT_ACTIVE}`}
                />
              </label>
            </Tooltip>
            <Tooltip tip={tiersLive ? 'Used when you pick Deep for a message' : TIER_NOT_ACTIVE}>
              <label className="stack">
                <span className="label">Thorough · for Deep</span>
                <Select<string>
                  value={draft.modelPolicy.heavy ?? ''}
                  onChange={(heavy) => editPolicy({ ...draft.modelPolicy, heavy: heavy || undefined })}
                  options={[{ value: '', label: 'Same as Main' }, ...modelOptions]}
                  disabled={!tiersLive}
                  ariaLabel={tiersLive ? 'Thorough model, used by Deep' : `Thorough model: ${TIER_NOT_ACTIVE}`}
                />
              </label>
            </Tooltip>
          </div>
          <p className="hint">
            The choice above fills these in. Changing Main here makes it “A specific model”, or “Cheapest that can do
            it” when Main is {routerName}.
          </p>
        </Collapsible>
      </Section>

      <Section title="Model limits" id="bot-limits">
        <RoutingLimits
          scope="agent"
          value={draft.routing?.constraints ?? null}
          inherited={state.workspace?.modelRouting ?? null}
          engine={state.engine}
          models={state.models}
          onChange={(constraints) =>
            patch({ routing: { preset, ...(constraints ? { constraints } : {}) } })
          }
        />
      </Section>

      {/*
        A repository is the one binding that decides whether this bot can run a
        command at all, so it sits above Connectors rather than among them: a
        connector widens what a bot can reach, this one changes what it can do.
      */}
      <Section title="Repository" id="bot-repo">
        {state.repos.length === 0 ? (
          <>
            <p className="hint hint--strong">
              No repository yet. An agent bound to one gets a checkout of its own in every
              conversation and can build, test and commit in it.
            </p>
            {/*
              This used to close the drawer and navigate to the Repositories
              screen, which does not exist any more -- and even while it did,
              it threw away whatever else you had edited in this profile to get
              you there. The form is right here now, and what it adds is bound
              to this bot on the way back.
            */}
            <RepoAdd onAdded={(repo) => patch({ repoId: repo.id })} />
          </>
        ) : (
          <>
            <label className="stack">
              <span className="label">Works in</span>
              <Select<string>
                value={draft.repoId ?? ''}
                onChange={(repoId) => patch({ repoId: repoId === '' ? null : repoId })}
                options={[
                  { value: '', label: 'No repository — cannot run commands' },
                  ...state.repos.map((r) => ({
                    value: r.id,
                    label: r.state === 'ready' ? r.name : `${r.name} (${r.state})`,
                  })),
                ]}
              />
            </label>
            <p className="hint">
              {draft.repoId
                ? 'Every command waits for you to approve it, and shows you the exact command ' +
                  'first. None run on a schedule with nobody watching.'
                : 'Without a repository this agent is never offered a way to run commands.'}
            </p>
          </>
        )}
      </Section>

      {/* Built in, not a connector: every bot searches and reads the web. The
          one thing a person does here is sign it in to a site that needs it. */}
      <Section title="Web" id="bot-web">
        <p className="hint">
          {bot.name} can search the web, read pages and use its own browser. It asks before clicking or typing on
          a site.
        </p>
        <BotBrowserSignIn bot={bot} />
      </Section>

      <Section title="Connectors" id="bot-connectors">
        {state.connectors.length === 0 ? (
          <>
            <p className="hint hint--strong">
              Nothing connected yet. This agent can search and read the web, but cannot touch your tools.
            </p>
            <div className="row-gap">
              <button
                type="button"
                className="btn"
                onClick={() => {
                  actions.setDrawer(null);
                  actions.setView({ kind: 'connectors' });
                }}
              >
                Browse connectors
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="checks">
              {state.connectors.map((c) => {
                const reading = readConnector(c);
                const given = draft.connectorIds.includes(c.id);
                return (
                  <div key={c.id} className="conn-pick">
                  <label className="check check--conn">
                    <input
                      type="checkbox"
                      checked={draft.connectorIds.includes(c.id)}
                      onChange={(e) =>
                        patch({
                          connectorIds: e.target.checked
                            ? [...draft.connectorIds, c.id]
                            : draft.connectorIds.filter((id) => id !== c.id),
                        })
                      }
                    />
                    <ConnectorTile kind={c.kind} size={22} />
                    <span className="check__label">{c.label}</span>
                    <span className={`state state--${reading.tone}`} title={reading.detail}>
                      <span className="state__dot" aria-hidden="true" />
                      {reading.headline}
                    </span>
                  </label>
                  {given ? (
                    <ConnectorTools
                      connector={c}
                      entry={state.catalog.find((e) => e.kind === c.kind)}
                      draft={draft}
                      defaultOpen={focus === 'approvals' && c.id === draft.connectorIds[0]}
                      onChange={(perms) => patch(perms)}
                    />
                  ) : null}
                  </div>
                );
              })}
            </div>
            <p className="hint">
              What this agent can reach. Only the ones ticked here are offered to it; everything else
              on the Connectors screen stays out of its hands, whatever its instructions say. Open a
              connector’s tools to allow, ask about or turn off each one for this agent.
            </p>
          </>
        )}
      </Section>

      <Section title="Tables" id="bot-tables">
        <BotTables
          botId={bot.id}
          onBrowse={() => {
            actions.setDrawer(null);
            actions.setView({ kind: 'tables' });
          }}
        />
      </Section>

      <Section title="Budget">
        <label className="stack">
          <span className="label">Bill to</span>
          <input
            className="field"
            list={`clients-${bot.id}`}
            placeholder={state.workspace?.billTo ? `${state.workspace.billTo} (the workspace's)` : 'No client'}
            value={draft.billTo ?? ''}
            maxLength={60}
            onChange={(e) => patch({ billTo: e.target.value.trim() ? e.target.value : null })}
          />
          <BillToSuggestions id={`clients-${bot.id}`} />
        </label>
        <p className="hint">
          The client this agent&rsquo;s runs are for, like &ldquo;Acme&rdquo;. Empty uses the workspace&rsquo;s. Every run
          records it, and on the Lobstack Gateway each call is tagged with it.
        </p>
        <label className="stack">
          <span className="label">Monthly cap (USD)</span>
          <NumberField
            inputRef={budget}
            value={draft.budgetUsd}
            min={0}
            step={5}
            unit="$"
            ariaLabel="Monthly cap in US dollars"
            onChange={(budgetUsd) => patch({ budgetUsd })}
          />
        </label>
        <p className="hint">
          Spent {formatUsd(presence.spendMtdUsd)} this month. 0 means no cap. When the cap is hit
          the agent pauses instead of spending more.
        </p>
      </Section>

      {/* Labs: agent payments. Its rules save with their own button, not with
          this profile's Save changes -- see BotWallet.tsx. */}
      {state.workspace?.labsPayments ? (
        <Section title="Wallet" id="bot-wallet">
          <BotWallet botId={bot.id} />
        </Section>
      ) : null}

      {/* Saved keys this agent may use (Settings › Passwords & keys). Ticks act at once. */}
      <Section title="Keys" id="bot-keys">
        <AgentKeys botId={bot.id} />
      </Section>

      {/* Only while there is something to save. Learning's Keep, Reject and
          Revoke act at once; a greyed Save bar under them read as "press Save
          too". */}
      {dirty ? (
        <footer className="drawer__foot">
          <span className="drawer__foot-note">Unsaved changes</span>
          <button type="button" className="btn btn--primary btn--tall" onClick={save}>
            Save changes
          </button>
          <button type="button" className="btn btn--tall" onClick={() => setDraft(bot)}>
            Revert
          </button>
        </footer>
      ) : null}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Connector                                                           */
/* ------------------------------------------------------------------ */

/**
 * Where a value is minted, on the provider's own site.
 *
 * This is the local-first stand-in for a consent screen. Claude can send you
 * through OAuth because it has a hosted redirect URI and a registered client
 * per provider; a desktop app that talks to a daemon on your own machine has
 * neither, so it asks for a token. The least it can do -- and the thing that
 * makes the difference between "paste a token" and a twenty-minute hunt -- is
 * name the page that issues one and the access it needs.
 *
 * Same anchor the message renderer already uses for links in a thread, so it
 * behaves the way every other link in the app does.
 */
function FieldLink({ url, label }: { url: string; label: string }): JSX.Element {
  return (
    <a className="linkish fieldlink" href={url} target="_blank" rel="noreferrer noopener">
      {label}
      <ArrowOut size={12} />
    </a>
  );
}

/**
 * What the connector gives a bot.
 *
 * Two lists that must never be confused with each other. `tools` is what the
 * server answered when the daemon started it; everything else is the
 * catalogue's guess, and is labelled as a guess. Presenting examples as
 * capabilities is how a user ends up asking a bot for something it was never
 * able to do.
 */
function ToolsBlock({
  tools,
  samples,
  checked,
}: {
  tools: string[] | null;
  samples: string[];
  checked: boolean;
}): JSX.Element {
  if (tools && tools.length > 0) {
    return (
      <>
        <ul className="tool-list tool-list--plain">
          {tools.map((tool) => (
            <li key={tool} title={tool}>
              {toolLabel(tool)}
            </li>
          ))}
        </ul>
        <p className="hint">
          What it reported the last time it started. An agent you give it to can do these, asking
          first where its approval setting says to.
        </p>
      </>
    );
  }

  if (samples.length === 0) {
    return (
      <p className="hint">
        {checked
          ? 'It reported no tools.'
          : 'Test the connection to see what it offers — it says when it starts.'}
      </p>
    );
  }

  return (
    <>
      <ul className="tool-list tool-list--plain tool-list--sample">
        {samples.map((tool) => (
          <li key={tool} title={tool}>
            {toolLabel(tool)}
          </li>
        ))}
      </ul>
      <p className="hint">Typical examples. Test the connection to see exactly what it offers.</p>
    </>
  );
}

/**
 * Give this connector to a bot, from here.
 *
 * Binding stays per bot -- this writes the same `connectorIds` the bot editor
 * writes, one bot at a time, and a connector nobody has ticked reaches nobody.
 * What changes is that you can finish the job where you started it, instead of
 * being told to go and find each bot.
 */
function GiveToBots({ connectorId }: { connectorId: Id }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [working, setWorking] = useState<Id | null>(null);

  /*
   * Unticking is the one removal here that can honestly be undone: nothing was
   * deleted, a bot just lost a grant, and giving it back is the same call the
   * other way. So the toast offers it -- re-reading the bot at the moment of
   * the click, so an undo adds this connector back to whatever the bot has
   * NOW rather than restoring a list that may since have changed.
   */
  const offerRebind = (botId: Id): void => {
    const after = botById(actions.store.getSnapshot(), botId);
    if (!after || after.connectorIds.includes(connectorId)) return; // it did not take
    const label = actions.store.getSnapshot().connectors.find((c) => c.id === connectorId)?.label;
    actions.store.toast('info', `${after.name} can no longer use ${label ?? 'this connector'}.`, {
      label: 'Undo',
      run: () => {
        const now = botById(actions.store.getSnapshot(), botId);
        if (!now || now.connectorIds.includes(connectorId)) return;
        void actions.updateBot(botId, { connectorIds: [...now.connectorIds, connectorId] });
      },
    });
  };

  if (state.bots.length === 0) {
    return <p className="hint hint--strong">No agents yet. The first one you make can have it.</p>;
  }

  return (
    <div className="checks">
      {state.bots.map((bot) => {
        const has = bot.connectorIds.includes(connectorId);
        return (
          <label key={bot.id} className="check">
            <input
              type="checkbox"
              checked={has}
              disabled={working === bot.id}
              onChange={() => {
                setWorking(bot.id);
                const connectorIds = has
                  ? bot.connectorIds.filter((id) => id !== connectorId)
                  : [...bot.connectorIds, connectorId];
                void actions
                  .updateBot(bot.id, { connectorIds })
                  .then(() => {
                    if (has) offerRebind(bot.id);
                  })
                  .finally(() => setWorking(null));
              }}
            />
            <span className="check__label">{bot.name}</span>
            {working === bot.id ? <Spinner /> : null}
          </label>
        );
      })}
    </div>
  );
}

/**
 * A connector's settings, from its catalogue entry. Used to add one and to
 * change one, so the two forms can never drift apart.
 *
 * `storedSecrets` is set when editing: a secret already in the credential
 * store is never shown back, so its box stays empty and says that empty keeps
 * it -- and it is not "missing" just because the box is.
 */
function ConnectorFields({
  entry,
  values,
  setValue,
  touched,
  touch,
  storedSecrets,
}: {
  entry: ConnectorCatalogEntry;
  values: Record<string, string>;
  setValue: (key: string, value: string) => void;
  touched: Record<string, boolean>;
  touch: (key: string) => void;
  storedSecrets?: boolean;
}): JSX.Element {
  return (
    <>
      {entry.fields.map((field) => {
        const value = values[field.key] ?? '';
        const kept = Boolean(storedSecrets && field.secret);
        const bad = touched[field.key] === true && field.required && !kept && !value.trim();

        if (field.input === 'toggle') {
          const on = /^(y|yes|true|1|on)$/i.test(value.trim());
          return (
            <div key={field.key} className="switch-row">
              <span className="switch-row__text">
                <span className="switch-row__label">{field.label}</span>
                {field.help ? <span className="hint">{field.help}</span> : null}
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={on}
                aria-label={field.label}
                className={`toggle${on ? ' is-on' : ''}`}
                onClick={() => setValue(field.key, on ? '' : 'yes')}
              >
                <span className="toggle__knob" />
              </button>
            </div>
          );
        }

        return (
          <label key={field.key} className="stack">
            <span className="label">
              {field.label}
              {field.required ? null : <span className="label__opt"> optional</span>}
            </span>
            <input
              className={`field${field.secret ? ' field--mono' : ''}${bad ? ' is-bad' : ''}`}
              type={field.secret ? 'password' : 'text'}
              placeholder={kept ? 'Saved — leave empty to keep it' : field.placeholder ?? ''}
              autoComplete={field.secret ? 'new-password' : 'off'}
              spellCheck={false}
              aria-invalid={bad}
              aria-describedby={bad ? `err-${field.key}` : undefined}
              value={value}
              onChange={(e) => setValue(field.key, e.target.value)}
              onBlur={() => touch(field.key)}
            />
            {bad ? (
              <span className="err" id={`err-${field.key}`}>
                {field.label} is needed — {entry.label} can’t start without it.
              </span>
            ) : field.help ? (
              <span className="hint">{field.help}</span>
            ) : null}
            {field.link ? <FieldLink url={field.link.url} label={field.link.label} /> : null}
          </label>
        );
      })}
      {entry.fields.some((f) => f.secret) ? (
        <p className="hint">
          Tokens and keys are encrypted on this computer, never put in the workspace database.
          Settings &rsaquo; Data says where the key that unlocks them is kept.
        </p>
      ) : null}
    </>
  );
}

/**
 * An installed connector.
 *
 * Test says what happened here rather than throwing a toast at the corner of
 * the screen: the message names the command that would run or the error that
 * came back, and it is worth reading next to the configuration it belongs to.
 */
function ConnectorEditor({ connector }: { connector: Connector }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [testing, setTesting] = useState(false);
  const [tools, setTools] = useState<string[] | null>(null);
  const [checked, setChecked] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [removing, setRemoving] = useState(false);
  const users = botsUsingConnector(state, connector.id);
  const entry = state.catalog.find((c) => c.kind === connector.kind);
  const reading = readConnector(connector, Date.now(), entry?.auth);

  /*
   * THE SETTINGS ARE EDITABLE NOW.
   *
   * They were a read-only table of raw keys -- `kind`, `transport`, `owner` --
   * while the failure copy said "fix it from its row", on a screen with no
   * way to fix anything. A refused token meant removing the connector, which
   * unbinds it from every bot, and adding it again.
   */
  const initial = useMemo(() => {
    const config = parseJsonObject(connector.configJson) ?? {};
    const out: Record<string, string> = {};
    for (const field of entry?.fields ?? []) {
      if (field.secret) continue;
      const v = config[field.key];
      if (v !== undefined && v !== null) out[field.key] = typeof v === 'string' ? v : JSON.stringify(v);
    }
    return out;
  }, [connector.configJson, entry]);
  const [label, setLabel] = useState(connector.label);
  const [values, setValues] = useState<Record<string, string>>(initial);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    setValues(initial);
    setLabel(connector.label);
  }, [initial, connector.label]);

  const secretTyped = (entry?.fields ?? []).some((f) => f.secret && (values[f.key] ?? '').trim());
  const dirty =
    label.trim() !== connector.label ||
    secretTyped ||
    (entry?.fields ?? []).some((f) => !f.secret && (values[f.key] ?? '') !== (initial[f.key] ?? ''));

  const test = async (): Promise<void> => {
    setTesting(true);
    const result = await actions.testConnector(connector.id, { deep: true });
    setTesting(false);
    setChecked(true);
    setTools(result?.tools ?? null);
  };

  const save = async (): Promise<void> => {
    if (!entry) return;
    const config: Record<string, unknown> = {};
    const secrets: Record<string, string> = {};
    for (const field of entry.fields) {
      const value = (values[field.key] ?? '').trim();
      if (field.secret) {
        if (value) secrets[field.key] = value;
      } else {
        config[field.key] = value;
      }
    }
    setSaving(true);
    const updated = await actions.updateConnector(connector.id, {
      ...(label.trim() && label.trim() !== connector.label ? { label: label.trim() } : {}),
      config,
      secrets,
    });
    setSaving(false);
    if (updated) {
      // Secrets are never shown back, so the boxes empty on success.
      setValues((v) => {
        const next = { ...v };
        for (const f of entry.fields) if (f.secret) delete next[f.key];
        return next;
      });
      actions.store.toast('info', `${updated.label} saved.`);
    }
  };

  return (
    <>
      <Section title="Status">
        <p className={`state state--${reading.tone} status-line`}>
          <span className="state__dot" aria-hidden="true" />
          {reading.headline}
        </p>
        <p className={`hint hint--strong${reading.tone === 'bad' ? ' err' : ''}`} role="status">
          {testing ? testingLine(connector) : reading.detail}
        </p>
        {reading.log && !testing ? <StartLogDetails log={reading.log} /> : null}
        {reading.fix && !testing ? <p className="fix-line">{reading.fix}</p> : null}
        <div className="row-gap">
          <button type="button" className="btn" disabled={testing} onClick={() => void test()}>
            {testing ? <Spinner /> : <Refresh />}
            {testing ? 'Testing…' : 'Test connection'}
          </button>
          <span className="hint hint--inline">{reading.tested}</span>
        </div>
        {/* Only when it is failing: a connector that works has nothing to report.
            The kind and the error go; its settings and its secrets do not. */}
        {reading.tone === 'bad' && !testing ? (
          <p className="hint">
            If this looks like a problem with Lobstack rather than with the service,{' '}
            <button
              type="button"
              className="linkish"
              onClick={() =>
                actions.store.openReport({
                  kind: 'connector',
                  what: `The ${entry?.label ?? connector.kind} connector is not working`,
                  message: `${reading.headline}: ${reading.detail}${reading.log ? `\n\n${reading.log}` : ''}`,
                })
              }
            >
              send a report
            </button>
            .
          </p>
        ) : null}
      </Section>

      <Section title="What it gives an agent">
        <ToolsBlock tools={tools} samples={entry?.sampleTools ?? []} checked={checked} />
      </Section>

      <Section title="Given to">
        <GiveToBots connectorId={connector.id} />
        <p className="hint">
          {users.length === 0
            ? 'No agent has it yet. Tick one and it can use it from its next message.'
            : 'An agent picks up a change from its next message.'}
        </p>
      </Section>

      {entry?.builtIn ? (
        <Section title="Built in now">
          <p className="hint hint--strong">
            Every agent can search, read and browse the web without this connector. You can remove it. To sign an agent
            in to a website, open that agent’s profile and use “Sign in to a website” under Web.
          </p>
        </Section>
      ) : null}

      <Section title="Settings">
        <ConnectorSignIn kind={connector.kind} connectorId={connector.id} again onDone={() => void test()} />
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <label className="stack">
            <span className="label">Name</span>
            <input className="field" value={label} onChange={(e) => setLabel(e.target.value)} />
          </label>
          {entry ? (
            <ConnectorFields
              entry={entry}
              values={values}
              setValue={(key, value) => setValues((v) => ({ ...v, [key]: value }))}
              touched={touched}
              touch={(key) => setTouched((t) => ({ ...t, [key]: true }))}
              storedSecrets={Boolean(connector.credentialRef)}
            />
          ) : (
            <p className="hint">This kind of connector is no longer in the catalogue, so its settings can’t be edited.</p>
          )}
          <div className="row-gap">
            <button type="submit" className="btn btn--primary" disabled={!dirty || saving || !entry}>
              {saving ? <Spinner /> : null} {saving ? 'Saving and testing…' : 'Save and test'}
            </button>
            {dirty ? (
              <button
                type="button"
                className="btn btn--quiet"
                onClick={() => {
                  setValues(initial);
                  setLabel(connector.label);
                }}
              >
                Revert
              </button>
            ) : null}
          </div>
        </form>
      </Section>

      {confirming ? (
        <div className="drawer__confirm">
          <Confirm
            text={
              <>
                Remove <strong>{connector.label}</strong>?{' '}
                {users.length > 0 ? (
                  <>
                    {users.length === 1 ? 'One agent uses it' : `${users.length} agents use it`} (
                    {users.map((b) => b.name).join(', ')}) and will lose it on its next message.{' '}
                  </>
                ) : null}
                Its saved token is deleted too. There is no undo.
              </>
            }
            confirmLabel="Remove connector"
            working={removing}
            onCancel={() => setConfirming(false)}
            onConfirm={() => {
              setRemoving(true);
              void actions.removeConnector(connector.id).then((ok) => {
                setRemoving(false);
                if (ok) actions.store.toast('info', `${connector.label} removed.`);
              });
            }}
          />
        </div>
      ) : (
        <footer className="drawer__foot">
          <button type="button" className="btn btn--danger btn--tall" onClick={() => setConfirming(true)}>
            Remove connector
          </button>
        </footer>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Connector: the add form                                             */
/* ------------------------------------------------------------------ */

/**
 * Adding a connector, from the catalogue entry's own field list.
 *
 * Two things this form insists on. Secrets say, in the open, where the value
 * is going -- the encrypted vault, never the workspace database -- because
 * that is the promise being made and a promise nobody reads is not one. And
 * the daemon tests the connector as part of adding it, so the verdict is shown
 * right here, success or the exact error, rather than a row appearing in a
 * list with a coloured dot and no explanation.
 */
function ConnectorAdd({ entry }: { entry: ConnectorCatalogEntry }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [values, setValues] = useState<Record<string, string>>({});
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [working, setWorking] = useState(false);
  const [result, setResult] = useState<Connector | null>(null);
  const [checking, setChecking] = useState(false);
  const [checked, setChecked] = useState(false);
  const [tools, setTools] = useState<string[] | null>(null);

  const incomplete = entry.fields.some((f) => f.required && !(values[f.key] ?? '').trim());
  const relayOffers = useSignInAvailable(entry.kind);
  const canSignIn = relayOffers === true || entry.kind === 'github';
  /*
   * A hosted server with standard sign-in. Its plain settings (a Supabase
   * project ref) are needed BEFORE the button, so they stay open above it;
   * only a pasted token -- the alternative to signing in -- is folded.
   */
  const direct = signsInDirectly(entry);
  const settingsFields = direct ? entry.fields.filter((f) => !f.secret) : [];
  const tokenFields = direct ? entry.fields.filter((f) => f.secret) : entry.fields;
  const settingsMissing = settingsFields.find((f) => f.required && !(values[f.key] ?? '').trim());
  const signInConfig = Object.fromEntries(
    settingsFields.map((f) => [f.key, (values[f.key] ?? '').trim()]).filter(([, v]) => v),
  );
  const tokenTyped = tokenFields.some((f) => f.secret && (values[f.key] ?? '').trim());

  /** A deep test, as a pasted token gets: the one question anyone has is "does it work". */
  const verify = async (connector: Connector): Promise<void> => {
    setResult(connector);
    setChecking(true);
    const tested = await actions.testConnector(connector.id, { deep: true });
    setChecking(false);
    setChecked(true);
    setTools(tested?.tools ?? null);
  };

  const signedIn = (connectorId: Id): void => {
    const connector = actions.store.getSnapshot().connectors.find((c) => c.id === connectorId);
    if (connector) void verify(connector);
  };

  const submit = async (): Promise<void> => {
    if (incomplete || working) {
      setTouched(Object.fromEntries(entry.fields.map((f) => [f.key, true])));
      return;
    }
    const config: Record<string, unknown> = {};
    const secrets: Record<string, string> = {};
    for (const field of entry.fields) {
      const value = (values[field.key] ?? '').trim();
      if (!value) continue;
      if (field.secret) secrets[field.key] = value;
      else config[field.key] = value;
    }
    setWorking(true);
    const connector = await actions.addConnector(entry.kind, config, secrets, entry.label);
    setWorking(false);
    if (!connector) return;
    /*
     * Tested straight away, all the way: adding used to stop at "Set up. Not
     * checked yet." and leave the one question anyone has -- does it work --
     * to a second button most people never pressed.
     */
    await verify(connector);
  };

  if (result) {
    // The row, not the response: a check run from this panel writes its verdict
    // back through `connector.updated`, and this must not go on saying "saved"
    // after the daemon has said "could not start it".
    const saved = state.connectors.find((c) => c.id === result.id) ?? result;
    const reading = readConnector(saved);
    const ok = saved.status !== 'error';

    return (
      <>
        <Section title={ok ? 'Added' : 'Added, but not working yet'}>
          <p className={`state state--${reading.tone} status-line`}>
            <span className="state__dot" aria-hidden="true" />
            {saved.label} — {reading.headline.toLowerCase()}
          </p>
          <p className={`hint hint--strong${reading.tone === 'bad' ? ' err' : ''}`} role="status">
            {checking ? testingLine(saved) : reading.detail}
          </p>
          {reading.log && !checking ? <StartLogDetails log={reading.log} /> : null}
          <div className="row-gap">
            <button
              type="button"
              className="btn"
              disabled={checking}
              onClick={() => {
                setChecking(true);
                void actions.testConnector(saved.id, { deep: true }).then((r) => {
                  setChecking(false);
                  setChecked(true);
                  setTools(r?.tools ?? null);
                });
              }}
            >
              {checking ? <Spinner /> : <Refresh />}
              {checking ? 'Testing…' : 'Test connection'}
            </button>
          </div>
          {reading.fix && !checking ? <p className="fix-line">{reading.fix}</p> : null}
          {ok ? null : (
            <div className="row-gap">
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => actions.setDrawer({ kind: 'connector', connectorId: saved.id })}
              >
                Fix its settings
              </button>
            </div>
          )}
        </Section>

        <Section title="What it gives an agent">
          <ToolsBlock tools={tools} samples={entry.sampleTools} checked={checked} />
        </Section>

        <Section title="Give it to an agent">
          <GiveToBots connectorId={saved.id} />
          <p className="hint">Nothing can use it until an agent has it.</p>
        </Section>

        <footer className="drawer__foot">
          <button
            type="button"
            className="btn btn--primary btn--tall"
            onClick={() => actions.setDrawer(null)}
          >
            Done
          </button>
          <button
            type="button"
            className="btn btn--tall"
            onClick={() => actions.setDrawer({ kind: 'connector', connectorId: saved.id })}
          >
            Open it
          </button>
        </footer>
      </>
    );
  }

  return (
    <>
      <Section title="What this is">
        <div className="drawer__lede">
          <ConnectorTile kind={entry.kind} size={34} />
          <p className="drawer__prose drawer__prose--tight">{entry.blurb}</p>
        </div>
        <p className="label">What it gives an agent</p>
        <ToolsBlock tools={null} samples={entry.sampleTools} checked={false} />
      </Section>

      {entry.status === 'requested' ? (
        <Section title={entry.blocker ? CONNECTOR_BLOCKER_LABELS[entry.blocker] : 'Not available yet'}>
          <p className="hint hint--strong">{entry.pendingNote ?? `${entry.label} can’t be added yet.`}</p>
        </Section>
      ) : null}

      {settingsFields.length > 0 ? (
        <Section title="Settings">
          <ConnectorFields
            entry={{ ...entry, fields: settingsFields }}
            values={values}
            setValue={(key, value) => setValues((v) => ({ ...v, [key]: value }))}
            touched={touched}
            touch={(key) => setTouched((t) => ({ ...t, [key]: true }))}
          />
        </Section>
      ) : null}

      {canSignIn ? (
        <Section title="Connect">
          <ConnectorSignIn
            kind={entry.kind}
            onDone={signedIn}
            {...(direct ? { config: signInConfig } : {})}
            blocked={settingsMissing ? `Fill in ${settingsMissing.label} first.` : null}
          />
        </Section>
      ) : null}

      {entry.status === 'requested' || (direct && tokenFields.length === 0) ? null : (() => {
        const form = (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <ConnectorFields
              entry={direct ? { ...entry, fields: tokenFields } : entry}
              values={values}
              setValue={(key, value) => setValues((v) => ({ ...v, [key]: value }))}
              touched={touched}
              touch={(key) => setTouched((t) => ({ ...t, [key]: true }))}
            />
            <button type="submit" className="sr-only">
              Add
            </button>
          </form>
        );
        // With a sign-in button above, the token form is the fallback, folded.
        return canSignIn ? (
          <Collapsible label="Paste a token instead" className="collapse--sub signin__fallback">
            {form}
          </Collapsible>
        ) : (
          <Section title="Settings">{form}</Section>
        );
      })()}

      <footer className="drawer__foot">
        {/* With a sign-in button, "Add" appears once a token is being typed:
            a disabled primary under a folded form reads as the wrong way in. */}
        {entry.status === 'requested' || (direct && !tokenTyped) ? null : !canSignIn || Object.values(values).some((v) => v.trim()) ? (
          <button
            type="button"
            className="btn btn--primary btn--tall"
            disabled={working || incomplete}
            onClick={() => void submit()}
          >
            {working ? <Spinner /> : null}
            {working ? 'Testing…' : canSignIn ? 'Add with this token' : `Add ${entry.label}`}
          </button>
        ) : null}
        <button
          type="button"
          className="btn btn--tall"
          disabled={working}
          onClick={() => actions.setDrawer(null)}
        >
          Cancel
        </button>
      </footer>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Routine                                                             */
/* ------------------------------------------------------------------ */

interface RoutineDraft {
  name: string;
  botId: Id;
  instructionMd: string;
  schedule: ScheduleDraft;
  enabled: boolean;
}

/** The form both the editor and the create flow use. */
function RoutineForm({
  draft,
  onChange,
  allowlist,
  sourceThreadId,
}: {
  draft: RoutineDraft;
  onChange: (draft: RoutineDraft) => void;
  allowlist: string[];
  sourceThreadId: Id | null;
}): JSX.Element {
  const state = useAppState();
  const actions = useActions();

  return (
    <>
      <Section title="Routine">
        <label className="stack">
          <span className="label">Name</span>
          <input
            className="field"
            value={draft.name}
            placeholder="Morning inbox sweep"
            onChange={(e) => onChange({ ...draft, name: e.target.value })}
          />
        </label>
        <label className="stack">
          <span className="label">Runs as</span>
          <Select<string>
            value={draft.botId}
            onChange={(botId) => onChange({ ...draft, botId })}
            options={state.bots.map((b) => ({
              value: b.id,
              label: b.name,
              glyph: <BotSigil id={b.id} name={b.name} size={16} />,
            }))}
          />
        </label>
        <p className="hint">
          It runs in a thread of its own, as this agent, under this agent&rsquo;s approval policy. You
          can move it to another agent at any time.
        </p>
      </Section>

      <Section title="Instruction">
        <textarea
          className="field field--measure"
          rows={10}
          value={draft.instructionMd}
          placeholder="What should happen, every time this runs."
          onChange={(e) => onChange({ ...draft, instructionMd: e.target.value })}
        />
        {sourceThreadId ? (
          <p className="hint">
            Distilled from{' '}
            <button
              type="button"
              className="linkish"
              onClick={() => void actions.openThread(sourceThreadId)}
            >
              the thread it was learned from
            </button>
            . Edit it freely — the routine sends this, not the original conversation.
          </p>
        ) : (
          <p className="hint">
            Written as an instruction, not a question: the agent reads this with no one on the other
            end to ask.
          </p>
        )}
      </Section>

      <Section title="Schedule">
        <ScheduleBuilder
          draft={draft.schedule}
          onChange={(schedule) => onChange({ ...draft, schedule })}
        />
        <label className="check check--wide">
          <input
            type="checkbox"
            className="switch"
            role="switch"
            checked={draft.enabled}
            onChange={(e) => onChange({ ...draft, enabled: e.target.checked })}
          />
          <span className="check__label">Enabled</span>
        </label>
        <p className="hint">
          Turning it off leaves everything as it is and stops the clock. The schedule only fires
          while this app is running.
        </p>
      </Section>

      <Section title="Allowed tools">
        {allowlist.length === 0 ? (
          <p className="hint hint--strong">
            No extra restriction. This routine can reach whatever its agent can reach, and asks for
            approval on the same things it asks about in a conversation — the agent&rsquo;s
            connectors and its approval policy are what bound it.
          </p>
        ) : (
          <>
            <ul className="tool-list">
              {allowlist.map((tool) => (
                <li key={tool}>{tool}</li>
              ))}
            </ul>
            <p className="hint">
              Learned from the source thread: these are the tools that run actually used, and the
              routine is held to them. It is read-only here — widening it means saving a new
              routine from a thread that did the wider thing.
            </p>
          </>
        )}
      </Section>
    </>
  );
}

function toDraft(routine: Routine): RoutineDraft {
  return {
    name: routine.name,
    botId: routine.botId,
    instructionMd: routine.instructionMd,
    schedule: draftFromCron(routine.scheduleCron),
    enabled: routine.enabled,
  };
}

function RoutineEditor({ routine }: { routine: Routine }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [draft, setDraft] = useState<RoutineDraft>(() => toDraft(routine));
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => setDraft(toDraft(routine)), [routine]);

  const cron = cronFromDraft(draft.schedule);
  const cronBad = cron !== null && !isValidCron(cron);
  const dirty = JSON.stringify(draft) !== JSON.stringify(toDraft(routine));
  const bot = botById(state, routine.botId);

  const save = async (): Promise<void> => {
    setSaving(true);
    const saved = await actions.updateRoutine(routine.id, {
      name: draft.name.trim() || routine.name,
      botId: draft.botId,
      instructionMd: draft.instructionMd,
      scheduleCron: cron,
      enabled: draft.enabled,
      // Whoever saves the schedule is whose clock it is read on.
      timezone: localTimeZone(),
    });
    setSaving(false);
    if (saved) actions.store.toast('info', `Saved “${saved.name}”.`);
  };

  return (
    <>
      <RoutineForm
        draft={draft}
        onChange={setDraft}
        allowlist={routine.toolAllowlist}
        sourceThreadId={routine.sourceThreadId}
      />

      <Section title="History">
        <table className="args">
          <tbody>
            <tr>
              <th scope="row">last run</th>
              <td className="args__plain">{formatRelative(routine.lastRunAt)}</td>
            </tr>
            <tr>
              <th scope="row">next run</th>
              <td className="args__plain">
                {routine.enabled && routine.nextRunAt
                  ? describeWhen(new Date(routine.nextRunAt))
                  : routine.enabled
                    ? 'not scheduled'
                    : 'disabled'}
              </td>
            </tr>
            <tr>
              <th scope="row">runs as</th>
              <td className="args__plain">
                {bot && !bot.archived ? bot.name : 'a deleted agent — choose another above, then turn it on'}
              </td>
            </tr>
            {routine.timezone ? (
              <tr>
                <th scope="row">time zone</th>
                <td className="args__plain">{routine.timezone.replace(/_/g, ' ')}</td>
              </tr>
            ) : null}
          </tbody>
        </table>
        <p className="hint">
          Every run, what each cost and what it said, its steps and its catch-up policy are in the canvas.{' '}
          <button
            type="button"
            className="linkish"
            onClick={() => {
              actions.setDrawer(null);
              canvasState.openRoutine(routine.id);
            }}
          >
            Open in Canvas
          </button>
        </p>
      </Section>

      {confirming ? (
        <div className="drawer__confirm">
          <Confirm
            text={
              <>
                Delete <strong>{routine.name}</strong>? The schedule stops and the instruction is
                gone. Threads it already ran stay where they are. There is no undo.
              </>
            }
            confirmLabel="Delete routine"
            working={deleting}
            onCancel={() => setConfirming(false)}
            onConfirm={() => {
              setDeleting(true);
              void actions.removeRoutine(routine.id).then((ok) => {
                setDeleting(false);
                if (ok) actions.store.toast('info', `Deleted “${routine.name}”.`);
              });
            }}
          />
        </div>
      ) : (
        <footer className="drawer__foot">
          <button
            type="button"
            className="btn btn--primary btn--tall"
            disabled={!dirty || saving || cronBad}
            onClick={() => void save()}
          >
            {saving ? <Spinner /> : null}
            {saving ? 'Saving…' : 'Save changes'}
          </button>
          <button
            type="button"
            className="btn btn--tall"
            disabled={running}
            onClick={() => {
              setRunning(true);
              void actions.runRoutine(routine.id).then((ok) => {
                setRunning(false);
                if (ok) actions.store.toast('info', `“${routine.name}” started.`);
              });
            }}
          >
            {running ? <Spinner /> : <Play />}
            {running ? 'Starting…' : 'Run now'}
          </button>
          <span className="drawer__foot-spacer" />
          <button
            type="button"
            className="btn btn--danger btn--tall"
            onClick={() => setConfirming(true)}
          >
            Delete
          </button>
        </footer>
      )}
    </>
  );
}

/**
 * Writing a routine from nothing.
 *
 * The same form as the editor, with `routine.create` behind it -- no source
 * thread, no learned allowlist, and the bot is chosen here rather than
 * inherited. A failure from the daemon (an empty instruction, a cron it will
 * not accept) is shown above the button that caused it rather than as a toast
 * in the far corner.
 */
function RoutineCreate(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [draft, setDraft] = useState<RoutineDraft>({
    name: '',
    botId: state.bots[0]?.id ?? '',
    instructionMd: '',
    schedule: { ...EMPTY_SCHEDULE },
    enabled: true,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errorBox = useRef<HTMLParagraphElement>(null);

  // An error at the bottom of a form taller than the drawer is an error nobody
  // sees, so it brings itself into view.
  useEffect(() => {
    if (error) errorBox.current?.scrollIntoView({ block: 'center', behavior: scrollMotion() });
  }, [error]);

  const cron = cronFromDraft(draft.schedule);
  const cronBad = cron !== null && !isValidCron(cron);
  const ready = draft.name.trim() !== '' && draft.instructionMd.trim() !== '' && !!draft.botId;

  const create = async (): Promise<void> => {
    setSaving(true);
    setError(null);
    const result = await actions.createRoutine({
      botId: draft.botId,
      name: draft.name.trim(),
      instructionMd: draft.instructionMd.trim(),
      scheduleCron: cron,
      enabled: draft.enabled,
    });
    setSaving(false);
    if (result.ok) actions.setDrawer({ kind: 'routine', routineId: result.routine.id });
    else setError(result.message);
  };

  return (
    <>
      <RoutineForm
        draft={draft}
        onChange={(next) => {
          setError(null);
          setDraft(next);
        }}
        allowlist={[]}
        sourceThreadId={null}
      />
      {error ? (
        <p className="err drawer__error" role="alert" ref={errorBox}>
          {error}
        </p>
      ) : null}
      <footer className="drawer__foot">
        <button
          type="button"
          className="btn btn--primary btn--tall"
          disabled={!ready || saving || cronBad}
          onClick={() => void create()}
        >
          {saving ? <Spinner /> : null}
          {saving ? 'Creating…' : 'Create routine'}
        </button>
        <button
          type="button"
          className="btn btn--tall"
          disabled={saving}
          onClick={() => actions.setDrawer(null)}
        >
          Cancel
        </button>
      </footer>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Channel members                                                     */
/* ------------------------------------------------------------------ */

/**
 * Who is in a channel.
 *
 * This is the one control in the app that decides who can be spoken to where.
 * The daemon resolves an `@mention` against `memberBotIds` and nothing else,
 * and it fails closed, so a bot outside this list cannot be addressed here and
 * cannot be handed work by a bot that is. The copy says that in as many words,
 * because a list of checkboxes labelled "Members" reads like decoration.
 *
 * Each tick is saved on the spot, like the connector's "give it to a bot" list:
 * there is no draft worth losing, and a Save button under three checkboxes is a
 * step that only exists to be forgotten.
 *
 * The last member cannot be unticked. `channel.update` would accept it -- the
 * daemon has no opinion -- and the result would be a channel nobody can be
 * reached in, permanently, since there is no way to delete one.
 */
function ChannelEditor({ channel }: { channel: Channel }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [working, setWorking] = useState<Id | null>(null);
  const members = channel.memberBotIds;

  if (state.bots.length === 0) {
    return (
      <p className="hint hint--strong">
        No agents yet. The first one you make can join this channel.
      </p>
    );
  }

  return (
    <>
      <Section title="Who can be reached here">
        <div className="checks">
          {state.bots.map((bot) => {
            const inChannel = members.includes(bot.id);
            const last = inChannel && members.length === 1;
            return (
              <label key={bot.id} className="check">
                <input
                  type="checkbox"
                  checked={inChannel}
                  disabled={working === bot.id || last}
                  onChange={() => {
                    setWorking(bot.id);
                    const next = inChannel
                      ? members.filter((id) => id !== bot.id)
                      : [...members, bot.id];
                    void actions
                      .setChannelMembers(channel.id, next)
                      .finally(() => setWorking(null));
                  }}
                />
                <BotSigil id={bot.id} name={bot.name} size={20} />
                <span className="check__label">{bot.name}</span>
                {working === bot.id ? <Spinner /> : null}
              </label>
            );
          })}
        </div>
        <p className="hint">
          An agent in this channel can be addressed with an <strong>@mention</strong> and can hand work
          to the others in it. One that is not in it cannot be reached from here at all — a message
          naming it is answered by nobody.
        </p>
        {members.length === 1 ? (
          <p className="hint hint--strong">
            The last member stays. A channel with nobody in it cannot be addressed, and there is no
            way to delete one.
          </p>
        ) : null}
      </Section>

      <Section title="Threads">
        <button
          type="button"
          className="btn"
          onClick={() => {
            actions.setDrawer(null);
            actions.setView({ kind: 'channel', channelId: channel.id });
          }}
        >
          Open the channel
        </button>
        <p className="hint">Every conversation in this channel, newest first.</p>
      </Section>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Shell                                                               */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* Workspace                                                           */
/* ------------------------------------------------------------------ */

/**
 * Rename a workspace, or delete it.
 *
 * Delete is the only control in this application that destroys a database
 * rather than archiving a row, so it is built to be hard to do by accident and
 * impossible to do by momentum: it is behind a disclosure, it needs the name
 * typed exactly, and the daemon checks that name again before it removes
 * anything. The last workspace has no delete at all -- not a disabled button
 * with a tooltip, nothing, because there is no version of this the user should
 * be talked out of.
 */
function WorkspaceEditor({ workspaceId }: { workspaceId: string }): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  const workspace = state.workspaces.find((w) => w.id === workspaceId);

  const [name, setName] = useState(workspace?.name ?? '');
  const [renaming, setRenaming] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);

  const [confirming, setConfirming] = useState(false);
  const [typed, setTyped] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  if (!workspace) return null;

  const last = state.workspaces.length <= 1;
  const isActive = workspace.id === state.activeWorkspaceId;
  const matches = typed.trim() === workspace.name;

  const save = async (): Promise<void> => {
    const next = name.trim();
    if (!next || next === workspace.name) {
      setName(workspace.name);
      return;
    }
    setRenaming(true);
    setRenameError(null);
    const result = await actions.renameWorkspace(workspace.id, next);
    setRenaming(false);
    if (!result.ok) {
      setRenameError(result.message);
      setName(workspace.name);
    }
  };

  const remove = async (): Promise<void> => {
    setDeleting(true);
    setDeleteError(null);
    const result = await actions.removeWorkspace(workspace.id, typed.trim());
    setDeleting(false);
    if (!result.ok) setDeleteError(result.message);
  };

  return (
    <>
      <Section title="Name">
        <input
          className="field"
          value={name}
          maxLength={60}
          disabled={renaming}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => void save()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
        />
        {renameError ? (
          <span className="err">{renameError}</span>
        ) : (
          <p className="hint">
            Renaming changes the name only. The workspace stays in the same place on disk, so
            nothing that points at it breaks.
          </p>
        )}
      </Section>

      <Section title="What is in it">
        <p className="hint">
          {workspace.bots === 1 ? '1 agent' : `${workspace.bots} agents`}
          {workspace.pendingApprovals > 0
            ? `, ${workspace.pendingApprovals} waiting on you`
            : ''}
          {workspace.activeRuns > 0
            ? `, ${workspace.activeRuns === 1 ? '1 run' : `${workspace.activeRuns} runs`} going`
            : ''}
          .
        </p>
        {!isActive ? (
          <p className="hint">
            This is not the workspace you are in. It is running anyway — its routines fire and its
            agents finish their work whether or not it is on screen.
          </p>
        ) : null}
      </Section>

      {last ? (
        <Section title="Delete">
          <p className="hint">
            This is your only workspace, so there is nothing to delete it into. Make another one
            first.
          </p>
        </Section>
      ) : (
        <Section title="Delete">
          {!confirming ? (
            <>
              <button
                type="button"
                className="btn btn--danger"
                onClick={() => {
                  setConfirming(true);
                  setTyped('');
                  setDeleteError(null);
                }}
              >
                Delete this workspace
              </button>
              <p className="hint">
                Permanent. Its database is removed from disk with every agent, channel, thread,
                message, run, connector, skill and routine in it. There is no undo and no archive.
              </p>
            </>
          ) : (
            <>
              <p className="hint hint--strong">
                Type <strong>{workspace.name}</strong> to confirm. This cannot be undone.
              </p>
              <input
                className="field"
                value={typed}
                autoFocus
                disabled={deleting}
                aria-label={`Type ${workspace.name} to confirm deletion`}
                placeholder={workspace.name}
                onChange={(e) => {
                  setTyped(e.target.value);
                  setDeleteError(null);
                }}
              />
              {deleteError ? <span className="err">{deleteError}</span> : null}
              <div className="row-gap">
                <button
                  type="button"
                  className="btn btn--danger-solid"
                  disabled={!matches || deleting}
                  onClick={() => void remove()}
                >
                  {deleting ? <Spinner /> : null}
                  Delete {workspace.name}
                </button>
                <button
                  type="button"
                  className="btn btn--quiet"
                  disabled={deleting}
                  onClick={() => setConfirming(false)}
                >
                  Cancel
                </button>
              </div>
            </>
          )}
        </Section>
      )}
    </>
  );
}

export function Drawer(): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  // The drawer that is open, or the one on its way out: it keeps drawing its
  // last contents while the exit plays (see lib/presence.ts).
  const presence = usePresence(state.drawer);
  const drawer = presence.value;
  const open = state.drawer !== null;

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') actions.setDrawer(null);
    };
    globalThis.addEventListener('keydown', onKey);
    return () => globalThis.removeEventListener('keydown', onKey);
  }, [open, actions]);

  if (!presence.mounted || !drawer) return null;

  let title = '';
  let subtitle = '';
  let body: JSX.Element | null = null;
  /** "Shared · edited by Maaz 2 h ago · History", for a bot or routine in a shared workspace. */
  let shared: JSX.Element | null = null;

  if (drawer.kind === 'bot') {
    const bot = botById(state, drawer.botId);
    if (!bot) return null;
    title = bot.name;
    subtitle = bot.role;
    shared = <SharedLine kind="bot" localId={bot.id} name={bot.name} />;
    body = <BotEditor bot={bot} focus={drawer.focus} />;
  } else if (drawer.kind === 'channel') {
    const channel = state.channels.find((c) => c.id === drawer.channelId);
    if (!channel) return null;
    title = displayChannelName(channel.name);
    const count = channel.memberBotIds.length;
    subtitle = count === 1 ? '1 agent in it' : `${count} agents in it`;
    body = <ChannelEditor channel={channel} />;
  } else if (drawer.kind === 'connector') {
    const connector = state.connectors.find((c) => c.id === drawer.connectorId);
    if (!connector) return null;
    title = connector.label;
    // What it is, in words -- the kind and transport were database vocabulary.
    subtitle = state.catalog.find((c) => c.kind === connector.kind)?.blurb ?? '';
    body = <ConnectorEditor connector={connector} />;
  } else if (drawer.kind === 'connector_add') {
    const entry = state.catalog.find((c) => c.kind === drawer.connectorKind);
    if (!entry) return null;
    title = `Add ${entry.label}`;
    subtitle = entry.custom ? 'Anything that speaks MCP' : 'Connect it once; give it to the agents that need it';
    body = <ConnectorAdd entry={entry} />;
  } else if (drawer.kind === 'workspace') {
    const workspace = state.workspaces.find((w) => w.id === drawer.workspaceId);
    if (!workspace) return null;
    title = workspace.name;
    subtitle = workspace.active ? 'The workspace you are in' : 'Another workspace';
    body = <WorkspaceEditor workspaceId={drawer.workspaceId} />;
  } else if (drawer.kind === 'routine_new') {
    title = 'New routine';
    subtitle = 'Work on a clock';
    body = <RoutineCreate />;
  } else {
    const routine = state.routines.find((r) => r.id === drawer.routineId);
    if (!routine) return null;
    title = routine.name;
    subtitle = cronToEnglish(routine.scheduleCron);
    shared = <SharedLine kind="routine" localId={routine.id} name={routine.name} />;
    body = <RoutineEditor routine={routine} />;
  }

  return (
    <>
      <div
        className="drawer__scrim"
        data-state={presence.state}
        onClick={() => actions.setDrawer(null)}
        aria-hidden="true"
      />
      <aside
        className="drawer"
        role="dialog"
        aria-label={title}
        aria-modal="false"
        data-state={presence.state}
        aria-hidden={open ? undefined : true}
        onAnimationEnd={presence.onAnimationEnd}
      >
        <header className="drawer__head">
          <div className="drawer__titles">
            <h2 className="drawer__title">{title}</h2>
            <p className="drawer__subtitle">{subtitle}</p>
            {shared}
          </div>
          <button
            type="button"
            className="btn btn--quiet drawer__close"
            onClick={() => actions.setDrawer(null)}
            aria-label="Close (Escape)"
          >
            <Cross />
          </button>
        </header>
        <div className="drawer__body">{body}</div>
      </aside>
    </>
  );
}

/**
 * What a test is doing while it runs. A stdio connector that has never started
 * here is downloaded by its first start, which can take a minute -- said up
 * front, because a silent minute reads as a hang.
 */
function testingLine(connector: Connector): string {
  if (connector.transport === 'stdio' && connector.checkOutcome !== 'reachable') {
    return 'Testing — downloading the connector (first time only), then starting it…';
  }
  return 'Testing — checking the credentials, then starting it…';
}

/** The exit code and the last lines a failed start printed, folded away. */
function StartLogDetails({ log }: { log: string }): JSX.Element {
  return (
    <details className="start-log">
      <summary>Show details</summary>
      <pre>{log}</pre>
    </details>
  );
}
