import { useRef, useState } from 'react';
import { AVATAR_HUES, STOCK_AVATARS, autoAvatar, readAvatar, stockValue, type StockAvatar } from '@harness/core';
import { imageToAvatar } from '../lib/avatarImage.js';
import { BotSigil } from './Sigil.js';
import { LobMascot } from './avatars.js';
import { Check, Plus, Spinner } from './Icon.js';

/**
 * Choose an agent's picture: Lob in the shape and colour its id gave it, Lob
 * in another head shape and colour, or an image of your own. Writes to a
 * draft through `onChange`, like every other field of the profile, so it
 * saves (and reverts) with them.
 *
 * Shape and colour are two choices, not 132 tiles: the shapes are drawn in
 * the colour currently chosen, and the colour row recolours whichever shape
 * the agent has.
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
  /* What the shapes and colours are drawn against: the pick, else the
     automatic one, else Lob's own. A legacy key reads as its new shape. */
  const picked: StockAvatar | null = current.kind === 'stock' ? { id: current.id, hue: current.hue } : null;
  const base: StockAvatar = picked ?? auto ?? { id: 'round', hue: 4 };
  const isAuto = value === null || (picked !== null && auto !== null && picked.id === auto.id && picked.hue === auto.hue);
  const choose = (a: StockAvatar): void =>
    onChange(auto && a.id === auto.id && a.hue === auto.hue ? null : stockValue(a));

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
      <div className="avpick__head">
        <LobMascot size={40} expression="happy" hue={base.hue} shape={base.id} label="" />
        <p className="hint">Every agent is Lob, in a head shape and colour of its own.</p>
      </div>
      <div className="avpick__grid" role="radiogroup" aria-label="Shape">
        <Choice on={isAuto} label="Automatic" onPick={() => onChange(null)}>
          <BotSigil id={botId} name={name} size={44} avatar={null} />
        </Choice>
        {uploaded ? (
          <Choice on label="Your image" onPick={() => onChange(uploaded)}>
            <BotSigil id={botId} name={name} size={44} avatar={uploaded} />
          </Choice>
        ) : null}
        {STOCK_AVATARS.map((a) => (
          <Choice
            key={a.id}
            on={!isAuto && !uploaded && picked?.id === a.id}
            label={a.name}
            onPick={() => choose({ id: a.id, hue: base.hue })}
          >
            <BotSigil id={botId} name={a.name} size={44} avatar={stockValue({ id: a.id, hue: base.hue })} />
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
      <div className="avpick__hues" role="radiogroup" aria-label="Colour">
        {AVATAR_HUES.map((label, i) => {
          const hue = i + 1;
          const on = !uploaded && base.hue === hue;
          return (
            <button
              key={label}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={label}
              title={label}
              className={`avpick__hue av-h${hue}${on ? ' is-on' : ''}`}
              onClick={() => choose({ id: base.id, hue })}
            />
          );
        })}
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
