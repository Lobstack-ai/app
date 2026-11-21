import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Check, Spinner } from '../../components/Icon.js';
import { Select, type SelectOption } from '../../components/Select.js';

/*
 * The parts Settings is built from (Brandon, 2026-10-27: "like Grok's").
 *
 *   Group   a small muted label, then a rounded card of rows
 *   Row     a name, at most one short line under it, the control on the right
 *   Switch  the toggle, as a real role="switch"
 *   Pill    the small round buttons a row carries
 *
 * Rows are separated by space, not rules, and nothing here says more than one
 * line: a part that needs a paragraph to explain itself is a part that needs
 * a better name.
 */

export function SectionHead({ title, action }: { title: string; action?: ReactNode }): JSX.Element {
  return (
    <header className="sx-head">
      <h2 className="sx-head__title" id="sx-title">
        {title}
      </h2>
      {action ? <div className="sx-head__action">{action}</div> : null}
    </header>
  );
}

export function Group({
  id,
  label,
  action,
  note,
  bare = false,
  children,
}: {
  /** Scrolled to by an old link (`settingsSections.ts`): rendered as `sx-<id>`. */
  id?: string;
  label?: string;
  /** A pill at the right of the label: "Add rule". */
  action?: ReactNode;
  /** One line under the card. */
  note?: ReactNode;
  /** The group's content draws its own surface (a table, a preview). */
  bare?: boolean;
  children: ReactNode;
}): JSX.Element {
  const labelId = useId();
  return (
    <section className="sx-group" id={id ? `sx-${id}` : undefined} aria-labelledby={label ? labelId : undefined}>
      {label || action ? (
        <div className="sx-group__head">
          {label ? (
            <h3 className="sx-group__label" id={labelId}>
              {label}
            </h3>
          ) : (
            <span />
          )}
          {action ? <div className="sx-group__action">{action}</div> : null}
        </div>
      ) : null}
      <div className={bare ? 'sx-bare' : 'sx-card'}>{children}</div>
      {note ? <p className="sx-note">{note}</p> : null}
    </section>
  );
}

/**
 * One setting. `control` sits on the right; `children` is what opens under
 * the row when it has more to it (a field, a list) and stays inside the card.
 */
export function Row({
  name,
  hint,
  control,
  children,
  nameId,
  lead,
  className,
}: {
  name: ReactNode;
  hint?: ReactNode;
  control?: ReactNode;
  children?: ReactNode;
  /** For a control that names itself by this row (`aria-labelledby`). */
  nameId?: string;
  /** An avatar or an icon in front of the name. */
  lead?: ReactNode;
  className?: string;
}): JSX.Element {
  return (
    <div className={`sx-row${className ? ` ${className}` : ''}`}>
      <div className="sx-row__line">
        {lead ? <span className="sx-row__lead">{lead}</span> : null}
        <div className="sx-row__text">
          <span className="sx-row__name" id={nameId}>
            {name}
          </span>
          {hint ? <span className="sx-row__hint">{hint}</span> : null}
        </div>
        {control ? <div className="sx-row__control">{control}</div> : null}
      </div>
      {children ? <div className="sx-row__body">{children}</div> : null}
    </div>
  );
}

/** A row whose control is a switch, labelled by the row's own name and hint. */
export function SwitchRow({
  name,
  hint,
  checked,
  disabled,
  busy,
  onChange,
  children,
}: {
  name: ReactNode;
  hint?: ReactNode;
  checked: boolean;
  disabled?: boolean;
  busy?: boolean;
  onChange: (next: boolean) => void;
  children?: ReactNode;
}): JSX.Element {
  const id = useId();
  return (
    <Row
      name={name}
      hint={hint}
      nameId={`${id}-name`}
      control={
        <Switch
          checked={checked}
          disabled={disabled}
          busy={busy}
          labelledBy={`${id}-name`}
          onChange={onChange}
        />
      }
    >
      {children}
    </Row>
  );
}

export function Switch({
  checked,
  disabled = false,
  busy = false,
  labelledBy,
  label,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean | undefined;
  busy?: boolean | undefined;
  labelledBy?: string;
  label?: string;
  onChange: (next: boolean) => void;
}): JSX.Element {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-labelledby={labelledBy}
      aria-label={labelledBy ? undefined : label}
      disabled={disabled}
      className={`toggle sx-switch${checked ? ' is-on' : ''}${busy ? ' is-busy' : ''}`}
      onClick={() => onChange(!checked)}
    >
      <span className="toggle__knob" />
    </button>
  );
}

export function Pill({
  children,
  onClick,
  primary = false,
  disabled = false,
  busy = false,
  label,
  type = 'button',
}: {
  children: ReactNode;
  onClick?: () => void;
  primary?: boolean;
  disabled?: boolean;
  busy?: boolean;
  /** For a pill whose words do not name what it acts on. */
  label?: string;
  type?: 'button' | 'submit';
}): JSX.Element {
  return (
    <button
      type={type}
      className={`sx-pill${primary ? ' sx-pill--primary' : ''}`}
      disabled={disabled || busy}
      aria-label={label}
      onClick={onClick}
    >
      {busy ? <Spinner size={12} /> : null}
      {children}
    </button>
  );
}

/** The compact dropdown a row carries on its right: "System ⌄". */
export function PillSelect<T extends string | number>({
  value,
  options,
  onChange,
  ariaLabel,
  disabled,
}: {
  value: T;
  options: SelectOption<T>[];
  onChange: (v: T) => void;
  ariaLabel: string;
  disabled?: boolean;
}): JSX.Element {
  return (
    <Select
      value={value}
      options={options}
      onChange={onChange}
      ariaLabel={ariaLabel}
      className="sx-sel"
      {...(disabled ? { disabled } : {})}
    />
  );
}

/* ------------------------------------------------------------------ */
/* Save on blur                                                        */
/* ------------------------------------------------------------------ */

export type SaveState = 'idle' | 'saving' | 'saved';

/**
 * The quiet acknowledgement beside a field's own label.
 *
 * Settings has no Save button: a field saves when you leave it, which is what
 * people already expect, and the alternative -- a form-wide submit -- means
 * every visit ends with wondering whether you pressed it. So the field has to
 * say for itself that it landed.
 */
export function Saved({ state }: { state: SaveState }): JSX.Element | null {
  if (state === 'idle') return null;
  if (state === 'saving') {
    return (
      <span className="saved saved--working">
        <Spinner size={12} />
        Saving
      </span>
    );
  }
  return (
    <span className="saved" role="status">
      <Check size={12} />
      Saved
    </span>
  );
}

/**
 * One field that saves itself.
 *
 * `value` is the committed value from the workspace; the draft is local until
 * blur. Saving only fires when something actually changed, so tabbing through
 * a settings page does not write four times.
 */
export function useSaveOnBlur(
  value: string,
  save: (next: string) => Promise<boolean>,
): {
  draft: string;
  setDraft: (v: string) => void;
  state: SaveState;
  commit: () => void;
} {
  const [draft, setDraft] = useState(value);
  const [state, setState] = useState<SaveState>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => setDraft(value), [value]);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const commit = (): void => {
    if (draft === value) return;
    setState('saving');
    void save(draft).then((ok) => {
      setState(ok ? 'saved' : 'idle');
      if (!ok) return;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setState('idle'), 2500);
    });
  };

  return { draft, setDraft, state, commit };
}
