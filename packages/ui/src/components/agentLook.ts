import type { LobFaceId } from '@harness/core';
import { GLYPHS } from '../desktop/glyphs.js';

/**
 * How an agent looks: one line drawing on a soft disc, from the approved
 * LobstackOS design (2026-12-26, replacing Lob's robot faces).
 *
 * An agent still stores `stock:<id>`, with the ids it always had, so nobody's
 * choice is lost and an older app reads a newer one's agents. Only what each
 * id draws has changed.
 */
export interface Look {
  /** What it shows, for the picker. */
  name: string;
  path: string;
  /** The disc, top to bottom. */
  from: string;
  to: string;
}

const PIPE = 'M5 12h12M13 7l5 5-5 5';
const LEDGER = 'M5 8h14M5 12h14M5 16h9';
const INBOX = 'M4 13h4l2 3h4l2-3h4M4 13l2-7h12l2 7v5H4z';
const PERSON = 'M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0';
const HEADSET = 'M4 13a8 8 0 0 1 16 0v4h-4v-5h4M4 13v4h4v-5H4';
const BOOKS = 'M6 4h12v16H6zM9 8h6M9 12h6M9 16h3';

export const LOOKS: Record<LobFaceId, Look> = {
  sphere: { name: 'Tray', path: INBOX, from: '#3B5A66', to: '#263C45' },
  star: { name: 'Arrow', path: PIPE, from: '#3B4A6B', to: '#26314A' },
  ring: { name: 'Book', path: BOOKS, from: '#6B5A3F', to: '#463A28' },
  bolt: { name: 'Search', path: GLYPHS.search, from: '#5A4A6B', to: '#3A2F48' },
  leaf: { name: 'Lines', path: LEDGER, from: '#3F5A4B', to: '#283B30' },
  diamond: { name: 'Person', path: PERSON, from: '#3F6B66', to: '#284643' },
  heart: { name: 'Circle', path: 'M4 12a8 8 0 1 0 16 0 8 8 0 0 0-16 0M8 12h8M12 8v8', from: '#6B3F5A', to: '#46283A' },
  spark: { name: 'Star', path: 'M12 3l2.6 6.4L21 12l-6.4 2.6L12 21l-2.6-6.4L3 12l6.4-2.6z', from: '#6B5040', to: '#47352A' },
  cube: { name: 'Code', path: GLYPHS.code, from: '#3F4A6B', to: '#283046' },
  moon: { name: 'Headset', path: HEADSET, from: '#4A3F6B', to: '#2E2846' },
  cone: { name: 'Peak', path: 'M5 17L12 6l7 11M8 13h8', from: '#5A6B3F', to: '#3A4628' },
  flower: { name: 'Bell', path: GLYPHS.bell, from: '#55555C', to: '#36363B' },
  headset: { name: 'Headset', path: HEADSET, from: '#4A3F6B', to: '#2E2846' },
  glasses: { name: 'Document', path: GLYPHS.doc, from: '#3F4A6B', to: '#283046' },
  pencil: { name: 'Pencil', path: GLYPHS.edit, from: '#6B3F5A', to: '#46283A' },
  hardhat: { name: 'Bolt', path: GLYPHS.bolt, from: '#6B5A3F', to: '#463A28' },
  eyeshade: { name: 'Lines', path: LEDGER, from: '#3F5A4B', to: '#283B30' },
  bowtie: { name: 'Arrow', path: PIPE, from: '#3B4A6B', to: '#26314A' },
};

/** An outside agent keeps its maker's own mark, on its maker's own color. */
export const BRAND_DISC: Readonly<Record<string, string>> = {
  claude: '#D97757',
  anthropic: '#D97757',
  openai: '#0D0D0F',
  githubcopilot: '#24292F',
  googlegemini: '#1F1F24',
  mistralai: '#16171A',
  qwen: '#615CED',
};
export const DISC = '#2B3040';
