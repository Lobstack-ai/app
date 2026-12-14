import type { CSSProperties } from 'react';
import { OFFERED_SKINS, type SkinId } from './registry.js';
import './picker.css';

/*
 * The skin choice: one small swatch per offered skin, as a radio group, so
 * arrow keys move between them and a screen reader hears "<name>, 2 of 2".
 * Hidden skins are left out (registry.ts). The swatch
 * is drawn from the registry's preview colours, not from the live tokens, so
 * every skin can be seen before it is chosen.
 */
export function SkinPicker({ value, onChange }: { value: SkinId; onChange: (id: SkinId) => void }): JSX.Element {
  return (
    <div className="skinpick" role="radiogroup" aria-label="Skin">
      {OFFERED_SKINS.map((skin) => {
        const swatch = {
          '--sw-ground': skin.preview.ground,
          '--sw-panel': skin.preview.panel,
          '--sw-ink': skin.preview.ink,
          '--sw-lamp': skin.preview.lamp,
        } as CSSProperties;
        return (
          <label key={skin.id} className={`skinpick__option${skin.id === value ? ' is-on' : ''}`} title={skin.description}>
            <input
              type="radio"
              className="skinpick__input"
              name="skin"
              value={skin.id}
              checked={skin.id === value}
              onChange={() => onChange(skin.id)}
            />
            <span className="skinpick__swatch" style={swatch} aria-hidden="true">
              <span className="skinpick__panel" />
              <span className="skinpick__line" />
              <span className="skinpick__light" />
            </span>
            <span className="skinpick__name">{skin.name}</span>
          </label>
        );
      })}
    </div>
  );
}
