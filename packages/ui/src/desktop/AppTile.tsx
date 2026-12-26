import { ConnectorTile } from '../components/ConnectorIcon.js';
import { BrandTile, hasBrand } from './Brand.js';

/** What an app is called here, and the design's name for its mark. */
const MARK: Record<string, string> = {
  gcal: 'googlecalendar',
  'google-calendar': 'googlecalendar',
  gdrive: 'googledrive',
  'google-drive': 'googledrive',
  google: 'gmail',
  'google-meet': 'googlemeet',
  postgres: 'postgresql',
  twitter: 'x',
  'telegram-approvals': 'telegram',
  onepassword: '1password',
  hf: 'huggingface',
};
export const markOf = (kind: string): string => MARK[kind] ?? kind.replace(/[-_](mcp|api|hosted)$/, '');

/** An app's own mark on its own color, as the design draws it; the app's older mark for one the design hasn't got. */
export function AppTile({ kind, size }: { kind: string; size: number }): JSX.Element {
  const k = markOf(kind);
  return hasBrand(k) ? <BrandTile k={k} size={size} /> : <ConnectorTile kind={kind} size={size} />;
}
