import { useEffect, useMemo, useState } from 'react';
import type { ApprovalPolicy, BotTemplate, ConnectorCatalogEntry, Id, Skill } from '@harness/core';
import { BOT_TEMPLATES, BOT_TEMPLATE_GROUPS } from '@harness/core';
import { BotSigil } from '../components/Sigil.js';
import { APPROVAL_POLICIES } from '../lib/policy.js';
import { offeredEntry, sameService } from '../lib/connector.js';
import { useActions, useAppState } from '../state/app.js';
import './views.css';

/**
 * Making a bot.
 *
 * WHY THIS SCREEN ASKS WHICH WAY YOU WANT TO GO BEFORE IT SHOWS YOU ANYTHING
 *
 * It used to open on three suggestion cards with a blank form reachable only
 * by editing one of them. Every field was already editable, so custom bots
 * worked -- and users reported that the product "only has the templates",
 * because a screen that opens as a list of cards is a screen that is asking
 * you to pick a card. The blank path existed and was invisible, which is the
 * same thing as not existing.
 *
 * So the first thing here is a choice between two paths of equal weight, and
 * the blank one is listed first. The second effect is that the template list
 * can be as long as it deserves to be: a dozen briefs are a wall when they are
 * the first thing you see and a useful catalogue when you have asked for them.
 *
 * The templates themselves live in `@harness/core`, shared with the daemon's
 * first-run seed, so the bots a new workspace starts with and the bots offered
 * here can no longer be two different lists.
 */

export interface Draft {
  /** The template it started from, or null for a blank. Never persisted. */
  from: BotTemplate | null;
  name: string;
  role: string;
  systemPrompt: string;
  approvalPolicy: ApprovalPolicy;
  skillIds: Id[];
}

const BLANK: Draft = {
  from: null,
  name: '',
  role: '',
  systemPrompt: '',
  approvalPolicy: 'ask_on_write',
  skillIds: [],
};

/**
 * A template, as a first draft of the form.
 *
 * `skills` is the workspace's own list, because a template names the starter
 * skills it wants by SLUG -- it is static data in `@harness/core` and cannot
 * know an id that only exists once a particular workspace has the skill. A slug
 * that matches nothing is skipped: a workspace can have removed a starter skill,
 * and a template quietly wanting one more than it gets is better than a create
 * screen that refuses to open.
 *
 * This used to be `skillIds: []` unconditionally, which is why four starter
 * skills shipped in every workspace attached to nothing and a bot whose stated
 * job was reviewing pull requests had to be told separately that the code-review
 * skill was relevant to it.
 */
export const fromTemplate = (t: BotTemplate, skills: readonly Skill[]): Draft => ({
  from: t,
  name: t.name,
  role: t.role,
  systemPrompt: t.systemPrompt,
  approvalPolicy: t.approvalPolicy,
  skillIds: t.skillSlugs
    .map((slug) => skills.find((s) => s.slug === slug)?.id)
    .filter((id): id is Id => Boolean(id)),
});

export function FirstBot(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [browsing, setBrowsing] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const first = state.bots.length === 0;

  // The connector registry, for naming what a template works on. Idempotent
  // and cached in the store, so this costs one request per session at most.
  useEffect(() => {
    void actions.refreshCatalog();
  }, [actions]);

  /*
   * The daemon refuses a duplicate name with a CONFLICT, and on a seeded
   * workspace the very first template most people open is already taken --
   * `Triage` is one of the three bots they can see in the rail. Catching it
   * here turns a failed button press into a rename.
   */
  const taken = useMemo(() => {
    const name = draft?.name.trim().toLowerCase() ?? '';
    if (!name) return false;
    return state.bots.some((b) => b.name.trim().toLowerCase() === name);
  }, [draft?.name, state.bots]);

  const create = async (): Promise<void> => {
    if (!draft || busy || taken) return;
    setBusy(true);
    await actions.createBot({
      name: draft.name.trim(),
      role: draft.role.trim(),
      systemPrompt: draft.systemPrompt,
      approvalPolicy: draft.approvalPolicy,
      ...(draft.skillIds.length > 0 ? { skillIds: draft.skillIds } : {}),
    });
    setBusy(false);
    setDraft(null);
    setBrowsing(false);
  };

  const patch = (p: Partial<Draft>): void => setDraft((d) => (d ? { ...d, ...p } : d));

  return (
    <div className="page page--calm">
      <header className="page__head first__head">
        <h1 className="page__title first__title">{first ? 'Start with one agent' : 'New agent'}</h1>
        <p className="first__lead">
          An agent is a name, a job, and how much rope you give it. Nothing here is a type it is stuck
          with — every field can be rewritten now, and again at any point afterwards.
        </p>
      </header>

      <div className="page__body page__body--narrow first__body">
        {draft ? (
          <Form
            draft={draft}
            taken={taken}
            busy={busy}
            onPatch={patch}
            onCreate={() => void create()}
            onBack={() => {
              setDraft(null);
              setBrowsing(draft.from !== null);
            }}
          />
        ) : browsing ? (
          <Catalogue
            onPick={(t) => setDraft(fromTemplate(t, state.skills))}
            onBack={() => setBrowsing(false)}
          />
        ) : (
          <Paths onBlank={() => setDraft(BLANK)} onBrowse={() => setBrowsing(true)} />
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* The fork                                                            */
/* ------------------------------------------------------------------ */

/**
 * Two ways in, weighted the same and ordered blank-first.
 *
 * The counts are on the second card so that "start from a written-up job" is a
 * concrete offer rather than a vague one; without a number the honest question
 * "how many, and of what?" can only be answered by clicking.
 */
function Paths({
  onBlank,
  onBrowse,
}: {
  onBlank: () => void;
  onBrowse: () => void;
}): JSX.Element {
  return (
    <>
      <div className="paths">
        <button type="button" className="path" onClick={onBlank}>
          <span className="path__name">Describe it yourself</span>
          <span className="path__blurb">
            Say what the job is in your own words. Nothing is filled in, and nothing is assumed —
            this is the whole product, not a fallback.
          </span>
          <span className="path__go">Start from nothing</span>
        </button>

        <button type="button" className="path" onClick={onBrowse}>
          <span className="path__name">Start from a written-up job</span>
          <span className="path__blurb">
            {BOT_TEMPLATES.length} briefs for work people hire a teammate for — watching a
            repository, answering with sources, chasing a checklist. Each one is a first draft you
            then edit.
          </span>
          <span className="path__go">Browse {BOT_TEMPLATES.length} of them</span>
        </button>
      </div>

      <p className="first__note">
        Nothing is created until you press the button at the end, and everything about an agent can be
        changed afterwards — what it is told, what it has learned, and what it is allowed to touch.
      </p>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* The catalogue                                                       */
/* ------------------------------------------------------------------ */

/**
 * Grouped, because a flat dozen is a wall.
 *
 * The headings name kinds of work rather than kinds of bot, so somebody
 * scanning for their own problem can discard four groups without reading the
 * entries inside them.
 *
 * Exported for the tests and nothing else: this package has no jsdom, so a
 * screen reached by a click cannot be reached at all unless the component
 * behind it can be rendered on its own.
 */
export function Catalogue({
  onPick,
  onBack,
}: {
  onPick: (t: BotTemplate) => void;
  onBack: () => void;
}): JSX.Element {
  return (
    <>
      <div className="row-gap first__back">
        <button type="button" className="btn" onClick={onBack}>
          Back
        </button>
        <span className="hint">Or describe your own instead — nothing here is required.</span>
      </div>

      {BOT_TEMPLATE_GROUPS.map((group) => {
        const inGroup = BOT_TEMPLATES.filter((t) => t.group === group.id);
        if (inGroup.length === 0) return null;
        return (
          <section className="block" key={group.id}>
            <h2 className="sect-title block__title">{group.title}</h2>
            <p className="hint block__lede">{group.blurb}</p>
            <div className="suggests">
              {inGroup.map((t) => (
                <button key={t.id} type="button" className="suggest" onClick={() => onPick(t)}>
                  <span className="suggest__avatar">
                    {/*
                     * Keyed on the TEMPLATE's id, not the bot's.
                     *
                     * With no id at all -- which is what this passed -- BotSigil
                     * renders its neutral placeholder, so all of these cards
                     * showed the same generic tile and the grid was a wall of
                     * identical marks. `t.id` is a stable string, `sigilShape`
                     * is a pure function of one, so each template now has its
                     * own figure and hue and the grid can be scanned.
                     *
                     * It is NOT a preview of the bot's mark, and cannot be: a
                     * bot's mark comes from the bot's own id so that it survives
                     * a rename, and that id does not exist until the bot does.
                     * This identifies the template.
                     */}
                    <BotSigil id={t.id} name={t.name} size={26} />
                  </span>
                  <span className="suggest__name">{t.name}</span>
                  <span className="suggest__blurb">{t.blurb}</span>
                </button>
              ))}
            </div>
          </section>
        );
      })}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* The form                                                            */
/* ------------------------------------------------------------------ */

/**
 * Everything about the bot that is worth deciding before it exists.
 *
 * Exported for the tests, as `Catalogue` is, and for the same reason.
 *
 * The four sections are the same four the profile drawer shows, in the same
 * order and under the same words, because the create screen is the first
 * lesson in what a bot is made of and teaching a different vocabulary here
 * costs the user the lesson.
 */
export function Form({
  draft,
  taken,
  busy,
  onPatch,
  onCreate,
  onBack,
}: {
  draft: Draft;
  taken: boolean;
  busy: boolean;
  onPatch: (p: Partial<Draft>) => void;
  onCreate: () => void;
  onBack: () => void;
}): JSX.Element {
  const state = useAppState();
  const named = draft.name.trim();

  return (
    <>
      <div className="row-gap first__back">
        <button type="button" className="btn" onClick={onBack} disabled={busy}>
          Back
        </button>
        <span className="hint">
          {draft.from
            ? `Starting from “${draft.from.name}”. Rewrite as much of it as you like.`
            : 'Starting from nothing.'}
        </span>
      </div>

      <section className="block">
        <h2 className="sect-title block__title">Who it is</h2>
        <label className="stack">
          <span className="label">Name</span>
          <input
            className={`field${taken ? ' is-bad' : ''}`}
            value={draft.name}
            autoFocus
            placeholder="Iris"
            onChange={(e) => onPatch({ name: e.target.value })}
          />
        </label>
        {taken ? (
          <span className="err">There is already an agent called {named}. Pick another name.</span>
        ) : null}
        <label className="stack">
          <span className="label">Role</span>
          <input
            className="field"
            value={draft.role}
            placeholder="handles inbound support triage"
            onChange={(e) => onPatch({ role: e.target.value })}
          />
        </label>
        <p className="hint">
          One line, in your words. It is shown beside the agent everywhere, and the agent is told it
          too — so it is a job description rather than a label.
        </p>
      </section>

      {/*
        The same field the profile calls "standing instructions", named the
        same way and doing the same thing, so moving between the two screens
        does not feel like learning a second concept.
      */}
      <section className="block">
        <h2 className="sect-title block__title">What it should do</h2>
        <textarea
          className="field"
          rows={10}
          value={draft.systemPrompt}
          placeholder={
            'What this agent does, what it should not do, and when it should come back to you ' +
            'rather than decide on its own.'
          }
          onChange={(e) => onPatch({ systemPrompt: e.target.value })}
        />
        <p className="hint">
          Read at the start of every conversation. You can keep working on it afterwards, and add
          skills and notes to it, from the agent’s own profile.
        </p>
      </section>

      {state.skills.length > 0 ? (
        <section className="block">
          <h2 className="sect-title block__title">Skills it starts with</h2>
          <div className="checks">
            {state.skills.map((sk) => (
              <label key={sk.id} className="check">
                <input
                  type="checkbox"
                  checked={draft.skillIds.includes(sk.id)}
                  onChange={(e) =>
                    onPatch({
                      skillIds: e.target.checked
                        ? [...draft.skillIds, sk.id]
                        : draft.skillIds.filter((id) => id !== sk.id),
                    })
                  }
                />
                <span className="check__label" title={sk.description || undefined}>
                  {sk.title}
                </span>
              </label>
            ))}
          </div>
          <p className="hint">
            A skill is a written procedure for one kind of work. Each carries its own “when to use
            this”, so the agent follows the matching one and ignores the rest.
          </p>
        </section>
      ) : null}

      <section className="block">
        <h2 className="sect-title block__title">How much rope</h2>
        <div className="radios" role="radiogroup" aria-label="Approval policy">
          {APPROVAL_POLICIES.map((p) => (
            <label key={p.value} className={`radio${draft.approvalPolicy === p.value ? ' is-on' : ''}`}>
              <input
                type="radio"
                name="new-bot-policy"
                checked={draft.approvalPolicy === p.value}
                onChange={() => onPatch({ approvalPolicy: p.value })}
              />
              <span className="radio__main">
                <span className="radio__label">{p.label}</span>
                <span className="radio__blurb">{p.blurb}</span>
              </span>
            </label>
          ))}
        </div>
      </section>

      {draft.from ? <Reach template={draft.from} /> : null}
      {draft.from?.labs ? <LabsNeed need={draft.from.labs} on={state.workspace?.labsPayments === true} /> : null}

      <div className="row-gap">
        <button
          type="button"
          className="btn btn--primary btn--tall"
          disabled={busy || !named || taken}
          onClick={onCreate}
        >
          {busy ? 'Creating…' : named ? `Create ${named}` : 'Create'}
        </button>
        <button type="button" className="btn btn--tall" disabled={busy} onClick={onBack}>
          Cancel
        </button>
      </div>
    </>
  );
}

/**
 * A job that only works with a Labs feature says how to turn it on, before
 * the button: an x402 Payments Agent with no wallet answers every request
 * with "I have no wallet", which reads as a broken template.
 */
export function LabsNeed({ need, on }: { need: 'payments'; on: boolean }): JSX.Element {
  return (
    <section className="block">
      <h2 className="sect-title block__title">Before it can pay</h2>
      <p className="hint hint--strong">
        {need === 'payments' && on
          ? 'Agent Payments is on. Once the agent exists, open its profile, go to Wallet and create its wallet, then fund it from the testnet faucets shown there and set its spending rules. Test money only, on Monad testnet.'
          : 'This job pays for things, which needs Agent Payments: turn it on in Settings → Labs. Then open the agent’s profile, go to Wallet and create its wallet, fund it from the testnet faucets shown there and set its spending rules. Test money only, on Monad testnet.'}
      </p>
    </section>
  );
}

/**
 * What the job needs to touch, and whether any of it is connected.
 *
 * Said before the button rather than discovered afterwards: a repo watcher
 * with no repository connected starts, answers, and is useless, and the
 * failure looks like the bot being bad at its job rather than like a missing
 * credential. Connectors are attached from the bot's profile and not here, so
 * this is a warning and not a form — creating the bot first and attaching
 * later is the right order, and saying so is cheaper than moving the whole
 * connector flow onto this screen.
 *
 * Renders nothing until the catalogue has loaded, so a slow or failed
 * `connector.catalog` shows no note rather than a list of bare registry keys.
 */
function Reach({ template }: { template: BotTemplate }): JSX.Element | null {
  const state = useAppState();

  const entries = useMemo(
    () =>
      template.connectorKinds
        .map((kind) => offeredEntry(state.catalog, kind))
        .filter((e): e is ConnectorCatalogEntry => e !== undefined),
    [template, state.catalog],
  );
  if (entries.length === 0) return null;

  const have = state.connectors.map((c) => c.kind);
  const missing = entries.filter((e) => !have.some((k) => sameService(k, e.kind)));
  const names = (list: ConnectorCatalogEntry[]): string =>
    list.map((e) => e.label).join(', ').replace(/, ([^,]*)$/, ' or $1');

  return (
    <section className="block">
      <h2 className="sect-title block__title">What it works on</h2>
      <p className="hint hint--strong">
        {missing.length === entries.length
          ? `This job is usually pointed at ${names(entries)}, and none of those is connected yet. ` +
            'The agent will be able to think and write, but it will not be able to reach anything.'
          : missing.length === 0
            ? `You have ${names(entries)} connected. Tick the ones it should reach in its profile ` +
              'once it exists — an agent is offered nothing until you do.'
            : `Usually pointed at ${names(entries)}. ${names(missing)} ${
                missing.length === 1 ? 'is' : 'are'
              } not connected yet.`}
      </p>
    </section>
  );
}
