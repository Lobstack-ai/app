import { useRef, useState } from 'react';
import { STOCK_AVATARS, autoAvatar, readAvatar } from '@harness/core';
import { imageToAvatar } from '../lib/avatarImage.js';
import { BotSigil } from './Sigil.js';
import { Check, Plus, Spinner } from './Icon.js';

/**
 * Choose an agent's picture: Lob in the colour its id gave it (Automatic),
 * Lob in another colour, or an image of your own. Writes to a draft through
 * `onChange`, like every other field of the profile, so it saves (and
 * reverts) with them.
 */
export function AvatarPicker({
  botId,
  name,
  value,
  onChange,
}: {
  botId: string | null;
  name: string;
  value: string | null;
  onChange: (value: string | null) => void;
}): JSX.Element {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const uploaded = value?.startsWith('data:') ? value : null;
  const auto = botId ? autoAvatar(botId) : null;
  const current = readAvatar(value);
  /* A legacy key reads as its colour, so it ticks that swatch. Picking the
     automatic colour saves null, so it stays Automatic if the rule changes. */
  const picked = current.kind === 'stock' ? current.id : null;
  const isAuto = value === null || (picked !== null && picked === auto);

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
          <BotSigil id={botId} name={name} size={40} avatar={null} />
        </Choice>
        {uploaded ? (
          <Choice on label="Your image" onPick={() => onChange(uploaded)}>
            <BotSigil id={botId} name={name} size={40} avatar={uploaded} />
          </Choice>
        ) : null}
        {STOCK_AVATARS.filter((a) => a.id !== auto).map((a) => (
          <Choice
            key={a.id}
            on={!isAuto && !uploaded && picked === a.id}
            label={a.name}
            onPick={() => onChange(`stock:${a.id}`)}
          >
            <BotSigil id={botId} name={a.name} size={40} avatar={`stock:${a.id}`} />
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
