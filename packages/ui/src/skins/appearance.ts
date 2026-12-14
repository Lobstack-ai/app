import { useSyncExternalStore } from 'react';
import { DEFAULT_SKIN, isOfferedSkin, skinById, type SkinId } from './registry.js';

/*
 * How the app looks on this device: the theme choice (light, dark, or match
 * the system) and the skin. Both are kept in this device's storage, never in
 * the workspace, so two computers on one workspace can look different and no
 * protocol change was needed.
 *
 * What reaches the stylesheet is two attributes on <html>:
 *
 *   data-theme  the theme actually painted, always `light` or `dark`. "Match
 *               system" is resolved here and followed as the system changes,
 *               so tokens.css needs one block per theme and no media query.
 *               (Before the first script runs, the build copies the light
 *               block under a prefers-color-scheme query -- vite.config.ts,
 *               systemThemeFallback -- so a light system never flashes dark.)
 *   data-skin   the skin's id. A dark-only skin forces data-theme to dark
 *               while it is on; the choice underneath is kept.
 */

const THEME_KEY = 'harness.theme';
const SKIN_KEY = 'harness.skin';

export type ThemeChoice = 'system' | 'light' | 'dark';
export type Theme = 'light' | 'dark';

function read(key: string): string | null {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null; // private mode, or storage refused: the defaults it is
  }
}

function write(key: string, value: string): void {
  try {
    globalThis.localStorage?.setItem(key, value);
  } catch {
    /* nothing to do: it still applies for this session */
  }
}

export function readTheme(): ThemeChoice {
  const v = read(THEME_KEY);
  return v === 'light' || v === 'dark' || v === 'system' ? v : 'system';
}

/**
 * The stored skin, or the default for anything this build does not know or
 * no longer offers (a hidden skin). The stored value is left as it is.
 */
export function readSkin(): SkinId {
  const v = read(SKIN_KEY);
  return isOfferedSkin(v) ? v : DEFAULT_SKIN;
}

function systemQuery(): MediaQueryList | null {
  return globalThis.matchMedia?.('(prefers-color-scheme: light)') ?? null;
}

/** The theme a choice paints under a skin. Dark is the design, so no answer means dark. */
export function effectiveTheme(choice: ThemeChoice, skin: SkinId, systemIsLight = systemQuery()?.matches ?? false): Theme {
  if (skinById(skin).modes === 'dark') return 'dark';
  if (choice === 'system') return systemIsLight ? 'light' : 'dark';
  return choice;
}

export interface Appearance {
  theme: ThemeChoice;
  skin: SkinId;
  /** What is painted. */
  effective: Theme;
}

let current: Appearance | null = null;
const listeners = new Set<() => void>();
let following = false;

function paint(): void {
  const theme = readTheme();
  const skin = readSkin();
  current = { theme, skin, effective: effectiveTheme(theme, skin) };
  const root = globalThis.document?.documentElement;
  if (root) {
    root.setAttribute('data-theme', current.effective);
    root.setAttribute('data-skin', skin);
  }
  for (const fn of listeners) fn();
}

/** Follow the system's light/dark while the choice is "Match system". Installed once. */
function follow(): void {
  if (following) return;
  following = true;
  systemQuery()?.addEventListener?.('change', () => paint());
}

export function applyTheme(choice: ThemeChoice): void {
  write(THEME_KEY, choice);
  follow();
  paint();
}

export function applySkin(id: SkinId): void {
  write(SKIN_KEY, isOfferedSkin(id) ? id : DEFAULT_SKIN);
  follow();
  paint();
}

/** Paint what this device has stored. The entry points call it before anything renders. */
export function applyAppearance(): void {
  follow();
  paint();
}

function snapshot(): Appearance {
  if (!current) {
    const theme = readTheme();
    const skin = readSkin();
    current = { theme, skin, effective: effectiveTheme(theme, skin) };
  }
  return current;
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** The theme choice, the skin and what is painted, kept current wherever either is changed. */
export function useAppearance(): Appearance {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
