import { useEffect, useRef, useState } from 'react';
import { useActions, useAppState } from '../state/app.js';
import { Check, ChevronDown, ChevronRight, Refresh, Spinner } from './Icon.js';
import {
  ENGINES,
  VENDORS,
  draftFrom,
  engineLabel,
  isDirty,
  lockReason,
  providerSetParams,
  storedKey,
  vendorKeys,
  type Engine,
  type ProviderDraft,
  type Vendor,
} from '../lib/provider.js';
import { Collapsible } from './Collapsible.js';
import { LobstackSignIn } from './LobstackSignIn.js';
import { useSlidingIndicator } from '../lib/indicator.js';
import './provider.css';

/**
 * Choosing which engine the bots run on, and giving it a key.
 *
 * WHY THIS IS A COMPONENT AND NOT A SETTINGS SECTION
 *
 * It has to appear in two places that are never on screen together. Settings
 * is where you would look for it; the sign-in gate is where you are standing
 * when you need it, because that screen replaces the entire workspace the
 * moment there is no working credential -- Settings included. A provider
 * picker that lives only in Settings is unreachable by exactly the person it
 * exists for.
 *
 * THE KEY IS WRITE-ONLY
 *
 * Nothing here can read a stored key back; `keyHint` is four characters so a
 * person can tell which key is in there, and that is all the daemon will say.
 * So an empty field is ambiguous by construction, and the form has to resolve
 * that ambiguity out loud: it says what will happen on save, and it gives an
 * explicit way to forget a key rather than making "clear the box" a gesture
 * nobody would guess. See lib/provider.ts for the rule itself.
 */
/**
 * `collapsible` is opt-in, and it has to be.
 *
 * This panel is rendered in two places: inside Settings, where it is the
 * tallest thing on the page and the reader has usually come for something
 * else -- and on the sign-in gate (views/NotSignedIn.tsx), under "Other ways
 * to run your bots", where a reader on Copilot or their own key cannot get
 * past it without using it. The gate owns that disclosure (and opens it for
 * exactly those readers); a second chevron inside it would put one more click
 * between a locked-out user and the control that unlocks them.
 *
 * So nothing passes `collapsible` today but a caller that wants it, and the
 * default is the safe one.
 */
export function ProviderPanel({
  title = 'AI account',
  collapsible = false,
  signIn = true,
  dense = false,
  engine,
}: {
  title?: string;
  /**
   * Settings › AI & Usage › Runtime: one runtime's row is open, so this is
   * that runtime's setup alone -- no choice of three above it, the account's
   * own words folded under Details, and the button says what it does.
   */
  engine?: Engine;
  collapsible?: boolean;
  /**
   * Settings' AI & Usage: the row above already says which account and
   * whether it is logged in, and every hint is held to one line.
   */
  dense?: boolean;
  /**
   * Offer "Log In with Lobstack" above the Gateway's key field. The sign-in
   * gate turns it off: its own, larger button already leads that page.
   */
  signIn?: boolean;
}): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const view = state.provider;

  /* A model on this computer is not one of this panel's choices yet (Settings › Local); it starts on Lobstack. */
  const configured = view?.configured === 'local' ? undefined : view?.configured;
  const [choice, setChoice] = useState<Engine>(engine ?? configured ?? 'lobstack');
  const fixed = engine !== undefined;
  /* The runtime in use: the engine running now, or (the demo engine) the one chosen. Same rule as lib/runtimes.ts. */
  const current = state.engine === 'lobstack' || state.engine === 'copilot' || state.engine === 'byok' ? state.engine : view?.configured;
  const [draft, setDraft] = useState<ProviderDraft>(() => draftFrom(view));
  const vendorSeg = useSlidingIndicator<HTMLDivElement>(draft.byok.vendor);
  const [busy, setBusy] = useState<'idle' | 'saving' | 'testing'>('idle');
  const [refusal, setRefusal] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  /*
   * "Use an API key instead" -- folded, for the Gateway, whenever the sign-in
   * is offered above it. Pasting a key is the fallback, not a second front
   * door: with both open, the field read as the next step after signing in.
   */
  const [keyOpen, setKeyOpen] = useState(false);
  const keyField = useRef<HTMLInputElement>(null);
  const [focusKey, setFocusKey] = useState(false);
  useEffect(() => {
    if (!focusKey) return;
    keyField.current?.focus();
    setFocusKey(false);
  }, [focusKey]);

  /*
   * The daemon's answer is the truth, and it arrives twice: once at boot and
   * again after every set or test. Re-seeding from it clears the key field,
   * which is the behaviour that matters -- a key that stayed on screen after
   * being saved would invite a second save that meant something different.
   */
  useEffect(() => {
    if (!view) return;
    setChoice(engine ?? (view.configured === 'local' ? 'lobstack' : view.configured));
    setDraft(draftFrom(view));
  }, [view, engine]);

  const locked = lockReason(view);
  const frozen = locked !== null || busy !== 'idle';
  const dirty = isDirty(view, choice, draft);
  const stored = storedKey(view, choice, draft.byok.vendor);
  const side = choice === 'lobstack' ? draft.lobstack : draft.byok;
  const detail = state.auth?.detail?.trim();
  const signedIn = state.auth?.authenticated === true;
  const offerSignIn = choice === 'lobstack' && signIn && !locked;
  // Open when asked for, and whenever something is typed in it: folding a
  // field that holds an unsaved key would hide what "Save" is about to do.
  const showKeyFields = !offerSignIn || keyOpen || draft.lobstack.key.edited;

  const setKey = (text: string): void => {
    setDraft((d) =>
      choice === 'lobstack'
        ? { ...d, lobstack: { ...d.lobstack, key: { text, edited: true } } }
        : { ...d, byok: { ...d.byok, key: { text, edited: true } } },
    );
  };

  /** Arm or disarm the explicit forget. Nothing is sent until save. */
  const setForget = (forget: boolean): void => {
    setDraft((d) =>
      choice === 'lobstack'
        ? { ...d, lobstack: { ...d.lobstack, key: { text: '', edited: forget } } }
        : { ...d, byok: { ...d.byok, key: { text: '', edited: forget } } },
    );
  };

  const setBaseUrl = (text: string): void => {
    setDraft((d) =>
      choice === 'lobstack'
        ? { ...d, lobstack: { ...d.lobstack, baseUrl: text } }
        : { ...d, byok: { ...d.byok, baseUrl: text } },
    );
  };

  const apply = async (): Promise<void> => {
    setBusy('saving');
    setRefusal(null);
    setNote(null);
    const result = await actions.setProvider(providerSetParams(choice, draft));
    setBusy('idle');
    if (!result.ok) {
      setRefusal(result.message);
      return;
    }
    /*
     * Only the good news needs saying here.
     *
     * A credential the new engine will not accept is quoted above, in the
     * engine's own words -- and it also moves this whole screen. Failing auth
     * is a whole-app state: App.tsx puts the sign-in gate in front of every
     * view the moment `auth.authenticated` goes false, so someone who switches
     * to an engine with a bad key lands on the gate mid-press. That is the
     * right place for them to be and it is not a dead end, because the gate
     * carries this same panel with the same stored view.
     */
    if (result.result.auth.authenticated) {
      setNote(`Now running on ${engineLabel(result.result.provider.engine)}.`);
    }
  };

  const test = async (): Promise<void> => {
    setBusy('testing');
    setRefusal(null);
    setNote(null);
    const result = await actions.testProvider();
    setBusy('idle');
    if (!result.ok) {
      setRefusal(result.message);
      return;
    }
    if (result.result.auth.authenticated) setNote('Checked. The credential works.');
  };

  const body = (
    <>
      {dense ? null : (
        <p className="prov__now">
          Running on <strong>{engineLabel(state.engine)}</strong>
          <span className={`chip ${signedIn ? 'chip--ok' : 'chip--bad'}`}>
            {signedIn ? 'logged in' : 'not logged in'}
          </span>
        </p>
      )}

      {/*
        * What the engine said, verbatim, and only ever verbatim.
        *
        * "Not signed in", "your token expired" and "this host is unreachable"
        * are three different problems with three different fixes, and every
        * paraphrase this screen has ever carried turned all of them into
        * "broken". Quoting costs nothing and is sometimes the whole answer.
        */}
      {detail && !fixed ? (
        <div className={`gate__said${signedIn ? ' gate__said--ok' : ''}`}>
          <span className="gate__said-label">What it said</span>
          <code className="gate__said-text">{detail}</code>
        </div>
      ) : null}

      {locked ? <p className="hint err prov__locked">{locked}</p> : null}

      {fixed ? null : (
      <div className="prov__choices" role="radiogroup" aria-label="AI account">
        {ENGINES.map((e) => (
          <button
            key={e.engine}
            type="button"
            role="radio"
            aria-checked={choice === e.engine}
            disabled={frozen}
            className={`prov-choice${choice === e.engine ? ' is-on' : ''}`}
            onClick={() => {
              setChoice(e.engine);
              setRefusal(null);
              setNote(null);
            }}
          >
            <span className="prov-choice__name">
              {e.name}
              {view?.configured === e.engine ? <span className="chip">chosen</span> : null}
            </span>
            <span className="prov-choice__cost">{e.cost}</span>
            <span className="prov-choice__needs">{e.needs}</span>
          </button>
        ))}
      </div>
      )}

      {choice === 'byok' ? (
        <div className="stack">
          <span className="label">Vendor</span>
          <div className="segmented" role="radiogroup" aria-label="Vendor" ref={vendorSeg}>
            {VENDORS.map((v) => (
              <button
                key={v.value}
                type="button"
                role="radio"
                aria-checked={draft.byok.vendor === v.value}
                disabled={frozen}
                className={`segmented__btn${draft.byok.vendor === v.value ? ' is-on' : ''}`}
                onClick={() =>
                  setDraft((d) => ({ ...d, byok: { ...d.byok, vendor: v.value as Vendor } }))
                }
              >
                {v.label}
              </button>
            ))}
          </div>
          <p className="hint">
            {VENDORS.find((v) => v.value === draft.byok.vendor)?.hint}
          </p>
          <SavedVendorKeys frozen={frozen} />
        </div>
      ) : null}

      {choice === 'copilot' && fixed ? (
        <p className="hint">Nothing to enter: it uses the GitHub Copilot sign-in on this computer. Not set up yet? Install it or sign in below.</p>
      ) : choice === 'copilot' && dense ? (
        <p className="hint">Nothing to enter: the Copilot CLI holds the login. Not logged in? Run copilot in a terminal once.</p>
      ) : choice === 'copilot' ? (
        <p className="hint hint--strong">
          Nothing to enter. The Copilot CLI holds the credential and this app reads the one it
          stored — there is no second login, and this window never sees your password or your
          token. If it says you are not signed in, run <code>copilot</code> in a terminal once.
        </p>
      ) : (
        <>
          {/* The Gateway's key without the Console: the same button as the
              gate's -- or, once signed in, the account it signed in to.
              Pasting is folded below it, for a key minted by hand. */}
          {offerSignIn ? (
            <>
              <LobstackSignIn
                variant={dense ? 'row' : 'inline'}
                onUseKey={() => {
                  setKeyOpen(true);
                  setFocusKey(true);
                }}
              />
              <button
                type="button"
                className="btn btn--quiet btn--sm prov__keytoggle"
                aria-expanded={showKeyFields}
                onClick={() => setKeyOpen((v) => !v)}
              >
                {showKeyFields ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                Use an API key instead
              </button>
            </>
          ) : null}
          {showKeyFields ? (
            <>
              <label className="stack">
                <span className="label">{choice === 'lobstack' ? 'Lobstack API key' : 'Vendor API key'}</span>
                <input
                  ref={keyField}
                  className="field field--mono"
                  type="password"
                  autoComplete="new-password"
                  spellCheck={false}
                  disabled={frozen}
                  placeholder={
                    choice === 'lobstack'
                      ? 'lsk_live_…'
                      : (VENDORS.find((v) => v.value === draft.byok.vendor)?.keyPlaceholder ?? 'sk-…')
                  }
                  value={side.key.text}
                  onChange={(e) => setKey(e.target.value)}
                />
              </label>
              <KeyState
                stored={stored}
                edited={side.key.edited}
                text={side.key.text}
                frozen={frozen}
                onForget={() => setForget(true)}
                onKeep={() => setForget(false)}
              />

              <label className="stack">
                <span className="label">
                  Base URL<span className="label__opt"> optional</span>
                </span>
                <input
                  className="field field--mono"
                  type="text"
                  spellCheck={false}
                  disabled={frozen}
                  placeholder={
                    choice === 'lobstack'
                      /* The real host, not the invented `api.` subdomain that was
                         here before — which does not resolve, and suggested a
                         shape for this field that is not the shape it wants. */
                      ? 'https://www.lobstack.ai'
                      : (VENDORS.find((v) => v.value === draft.byok.vendor)?.baseUrlPlaceholder ?? '')
                  }
                  value={side.baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                />
              </label>
              <p className="hint">
                {dense
                  ? choice === 'lobstack'
                    ? 'Empty means Lobstack’s own address.'
                    : 'Empty means the vendor’s own host; or an OpenAI-compatible endpoint.'
                  : choice === 'lobstack'
                  ? 'Empty means Lobstack’s own address. The host only — if you paste the ' +
                    'https://www.lobstack.ai/api/gateway/v1 the docs give you for an SDK, the path is dropped.'
                  : 'Empty means the vendor’s own host. This is where an OpenAI-compatible endpoint goes — Azure, OpenRouter, Together, or a local Ollama or LM Studio.'}
              </p>
            </>
          ) : null}
        </>
      )}

      <div className="gate__actions">
        <button
          type="button"
          className="btn btn--primary"
          disabled={frozen || !(dirty || (fixed && current !== choice))}
          onClick={() => void apply()}
        >
          {busy === 'saving' ? <Spinner /> : <Check />}
          {busy === 'saving' ? 'Switching…' : fixed ? (current === choice ? 'Save' : 'Use as default') : 'Save and switch'}
        </button>
        <button
          type="button"
          className="btn"
          disabled={busy !== 'idle'}
          onClick={() => void test()}
        >
          {busy === 'testing' ? <Spinner /> : <Refresh />}
          {busy === 'testing' ? 'Testing…' : 'Test connection'}
        </button>
      </div>

      {refusal ? (
        <p className="hint err" role="alert">
          {refusal}
        </p>
      ) : null}
      {note ? (
        <p className="hint hint--strong" role="status">
          {note}
        </p>
      ) : null}
      {fixed && detail && current === choice ? (
        <Collapsible label="Details" className="collapse--sub" level="h3">
          <code className="gate__said-text">{detail}</code>
        </Collapsible>
      ) : null}
      {dense ? (
        <p className="hint">Switching stops any agent that is working now. Your conversations stay.</p>
      ) : (
      <p className="hint">
        Switching ends every conversation that is running right now. Your threads survive — the
        transcript is ours — but an agent that was midway through a long piece of work starts its
        next turn without the old account’s own memory of it.
      </p>
      )}
    </>
  );

  /*
   * Closed, this section still answers the question it exists to answer --
   * which engine, and does the credential work. That is the whole bar for
   * collapsing something: if the closed state cannot say that, collapsing has
   * only made the page shorter and the reader less informed.
   */
  if (collapsible) {
    return (
      <Collapsible
        label={title}
        className="prov"
        summary={`${engineLabel(state.engine)} · ${signedIn ? 'logged in' : 'not logged in'}`}
      >
        {body}
      </Collapsible>
    );
  }

  return (
    <section className="sect prov">
      {title ? <h2 className="sect__title">{title}</h2> : null}
      {body}
    </section>
  );
}

/**
 * The one sentence that says what an empty box is about to mean.
 *
 * Without it the form is a trap in both directions: leave it blank meaning
 * "keep my key" and it might have been wiped, or clear it meaning "forget
 * that" and nothing happens. Saying it in advance is cheaper than either.
 */
function KeyState({
  stored,
  edited,
  text,
  frozen,
  onForget,
  onKeep,
}: {
  stored: { hasKey: boolean; keyHint: string } | null;
  edited: boolean;
  text: string;
  frozen: boolean;
  onForget: () => void;
  onKeep: () => void;
}): JSX.Element {
  const clearing = edited && text.trim() === '';

  if (clearing && stored?.hasKey) {
    return (
      <p className="hint err prov__keystate">
        Saving now forgets the stored key.{' '}
        <button type="button" className="btn btn--quiet btn--inline" disabled={frozen} onClick={onKeep}>
          Keep it
        </button>
      </p>
    );
  }
  if (edited && text.trim() !== '') {
    return (
      <p className="hint hint--strong prov__keystate">
        {stored?.hasKey ? 'This replaces the stored key when you save.' : 'Saved when you switch.'}
      </p>
    );
  }
  if (stored?.hasKey) {
    return (
      <p className="hint hint--strong prov__keystate">
        {stored.keyHint ? `A key is already stored — ${stored.keyHint}.` : 'A key is already stored.'} Leave
        this blank and it stays, including if you switch away and come back.{' '}
        <button
          type="button"
          className="btn btn--quiet btn--inline"
          disabled={frozen}
          onClick={onForget}
        >
          Forget it
        </button>
      </p>
    );
  }
  return <p className="hint prov__keystate">No key stored for this one yet.</p>;
}

/**
 * Which vendors have a key saved on this computer, and a way to remove one.
 *
 * Each vendor keeps its own key, so this is a list and not a single line:
 * someone with an OpenAI key and an Anthropic key can see both are there,
 * which one the bots use, and remove either without touching the other. It
 * says "saved" and nothing more -- not even the last four characters of a key
 * that is not in use. Removing asks once, in the row, because it cannot be
 * undone from here: the key would have to be pasted again.
 */
function SavedVendorKeys({ frozen }: { frozen: boolean }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const rows = vendorKeys(state.provider);
  const [confirming, setConfirming] = useState<Vendor | null>(null);
  const [removing, setRemoving] = useState<Vendor | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const remove = async (vendor: Vendor, label: string): Promise<void> => {
    setRemoving(vendor);
    setMessage(null);
    const result = await actions.forgetVendorKey(vendor);
    setRemoving(null);
    setConfirming(null);
    setMessage(result.ok ? `Removed the ${label} key.` : result.message);
  };

  return (
    <div className="prov-keys" aria-label="Saved keys">
      <span className="label">Saved keys</span>
      <ul className="prov-keys__list">
        {rows.map((row) => (
          <li key={row.vendor} className="prov-keys__row">
            <span className="prov-keys__name">{row.label}</span>
            <span className="prov-keys__state">
              {row.hasKey ? 'Key saved' : 'No key'}
              {row.inUse ? <span className="chip">in use</span> : null}
            </span>
            {row.hasKey ? (
              confirming === row.vendor ? (
                <span className="prov-keys__confirm">
                  {row.inUse ? 'Your agents stop until you add a key again. ' : null}
                  <button
                    type="button"
                    className="btn btn--quiet btn--inline"
                    disabled={frozen || removing !== null}
                    onClick={() => void remove(row.vendor, row.label)}
                  >
                    {removing === row.vendor ? 'Removing…' : 'Remove it'}
                  </button>
                  <button
                    type="button"
                    className="btn btn--quiet btn--inline"
                    disabled={removing !== null}
                    onClick={() => setConfirming(null)}
                  >
                    Keep it
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  className="btn btn--quiet btn--inline"
                  disabled={frozen || removing !== null}
                  onClick={() => {
                    setMessage(null);
                    setConfirming(row.vendor);
                  }}
                >
                  Remove
                </button>
              )
            ) : null}
          </li>
        ))}
      </ul>
      {message ? (
        <p className="hint" role="status">
          {message}
        </p>
      ) : null}
    </div>
  );
}
