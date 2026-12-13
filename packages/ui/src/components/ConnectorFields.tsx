import type { ConnectorCatalogEntry } from '@harness/core';
import { ArrowOut } from './Icon.js';

/*
 * A connector's fields, from its catalogue entry: the Apps & Skills window's add and
 * edit forms, and the connect card in a conversation (SetupCard.tsx), so the
 * three can never drift apart. Moved out of Drawer.tsx unchanged.
 */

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
export function FieldLink({ url, label }: { url: string; label: string }): JSX.Element {
  return (
    <a className="linkish fieldlink" href={url} target="_blank" rel="noreferrer noopener">
      {label}
      <ArrowOut size={12} />
    </a>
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
export function ConnectorFields({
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
          Settings &rsaquo; Advanced &rsaquo; Data says where the key that unlocks them is kept.
        </p>
      ) : null}
    </>
  );
}
