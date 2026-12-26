import { useRef, useState } from 'react';
import { LOB_JOBS, STOCK_AVATARS, botFace, readAvatar } from '@harness/core';
import { imageToAvatar } from '../lib/avatarImage.js';
import { BotSigil } from './Sigil.js';
import { LOOKS } from './agentLook.js';
import { Check, Plus, Spinner } from './Icon.js';

/**
 * Choose an agent's picture: Lob with the antenna tip its id gave it, or the
 * job a template dressed it for (Automatic), Lob with another tip, or an
 * image of your own. Writes to a draft through `onChange`, like every other
 * field of the profile, so it saves (and reverts) with them.
 *
 * An outside agent never wears Lob (Sigil.tsx), so it is offered only its
 * letters (Automatic) or an image.
 */
export function AvatarPicker({
  botId,
  name,
  role = null,
  outside = false,
  value,
  onChange,
}: {
  botId: string | null;
  name: string;
  /** The role as it stands in the draft: a job template's role gives its job face. */
  role?: string | null;
  outside?: boolean;
  value: string | null;
  onChange: (value: string | null) => void;
}): JSX.Element {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const uploaded = value?.startsWith('data:') ? value : null;
  /* No id yet (a new agent): its face is not known until it exists, so Automatic is the placeholder. */
  const autoFace = botId ? botFace({ id: botId, role }) : null;
  const auto = autoFace?.kind === 'lob' ? autoFace.id : null;
  const current = readAvatar(value);
  /* A legacy key reads as its face, so it ticks that swatch. Picking the
     automatic face saves null, so it stays Automatic if the rule changes. */
  const picked = current.kind === 'stock' ? current.id : null;
  const isAuto = value === null || (picked !== null && picked === auto);
  /* A job face is never offered, only kept: one a template stamped, whose role has since changed. */
  const keptJob = picked && !isAuto && LOB_JOBS.some((j) => j.id === picked) ? LOB_JOBS.find((j) => j.id === picked)! : null;
  const choices = outside ? [] : [...(keptJob ? [keptJob] : []), ...STOCK_AVATARS.filter((a) => a.id !== auto)];

  async function pick(file: File | undefined): Promise<void> {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      onChange(await imageToAvatar(file));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }

  return (
    <div className="avpick">
      <div className="avpick__grid" role="radiogroup" aria-label="Picture">
        <Choice on={isAuto} label="Automatic" onPick={() => onChange(null)}>
          {outside ? (
            <BotSigil id={botId} name={name} size={40} avatar={null} />
          ) : (
            <BotSigil id={null} name={auto ? name : undefined} size={40} avatar={auto ? `stock:${auto}` : null} />
          )}
        </Choice>
        {uploaded ? (
          <Choice on label="Your image" onPick={() => onChange(uploaded)}>
            <BotSigil id={botId} name={name} size={40} avatar={uploaded} />
          </Choice>
        ) : null}
        {choices.map((a) => (
          <Choice
            key={a.id}
            on={!isAuto && !uploaded && picked === a.id}
            label={LOOKS[a.id].name}
            onPick={() => onChange(`stock:${a.id}`)}
          >
            <BotSigil id={null} name={LOOKS[a.id].name} size={40} avatar={`stock:${a.id}`} />
          </Choice>
        ))}
        <button
          type="button"
          className="avpick__upload"
          onClick={() => input.current?.click()}
          disabled={busy}
          title="Upload an image"
        >
          {busy ? <Spinner /> : <Plus size={16} />}
          <span>Upload</span>
        </button>
      </div>
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        hidden
        onChange={(e) => void pick(e.target.files?.[0])}
      />
      {error ? <p className="err">{error}</p> : <p className="hint">An image is cropped square and kept small. PNG, JPEG, WebP or GIF.</p>}
    </div>
  );
}

function Choice({
  on,
  label,
  onPick,
  children,
}: {
  on: boolean;
  label: string;
  onPick: () => void;
  children: React.ReactNode;
}): JSX.Element {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      aria-label={label}
      title={label}
      className={`avpick__choice${on ? ' is-on' : ''}`}
      onClick={onPick}
    >
      {children}
      {on ? (
        <span className="avpick__tick" aria-hidden="true">
          <Check size={11} />
        </span>
      ) : null}
    </button>
  );
}
