import type { ReactNode } from 'react';
import { BOT_TEMPLATES, templateAvatar, type ConnectorCatalogEntry } from '@harness/core';
import type { Actions } from '../../state/app.js';
import { BotSigil } from '../../components/Sigil.js';
import { ConnectorTile } from '../../components/ConnectorIcon.js';
import { freeName } from '../../lib/starterJobs.js';
import { BrandTile, hasBrand } from '../Brand.js';
import { fromTemplate, makeAgent } from '../../views/FirstBot.js';

/** What setup offers from the Store: only what is in it and can be added today. */

export interface Offer {
  id: string;
  name: string;
  note: string;
  agent: boolean;
  tile: (size: number) => ReactNode;
}
/** In the design's order, then others most people have. One that can't be added yet is left out. */
const APPS: ReadonlyArray<readonly [kind: string, note: string]> = [
  ['notion', 'Notes and docs'],
  ['spotify', 'Music'],
  ['zoom', 'Calls'],
  ['whatsapp', 'Messages'],
  ['figma', 'Design'],
  ['gmail', 'Agents can read mail you allow'],
  ['google-calendar', 'Agents can see free time'],
  ['github', 'Code agents can open pull requests'],
  ['quickbooks', 'Ledger can match invoices'],
  ['slack', 'Agents can read channels you allow'],
  ['linear', 'Issues and projects'],
  ['stripe', 'Ledger can match payouts'],
  ['todoist', 'To-do lists'],
  ['airtable', 'Tables and records'],
  ['hubspot', 'Contacts and deals'],
];
/** Where the design's mark has another name. */
const MARK: Record<string, string> = { 'google-calendar': 'googlecalendar' };
const AGENTS: ReadonlyArray<readonly [template: string, note: string]> = [
  ['reply-drafter', 'Reads email, drafts replies'],
  ['ledger', 'Matches payouts, finds what’s off'],
  ['research', 'Finds and compares, read only'],
];
export function offers(catalog: readonly ConnectorCatalogEntry[], have: ReadonlyArray<{ kind: string }>): Offer[] {
  const apps = APPS.flatMap(([kind, note]) => {
    const e = catalog.find((c) => c.kind === kind);
    if (!e || e.status !== 'available' || have.some((c) => c.kind === kind)) return [];
    return [{ id: kind, name: e.label, note, agent: false, tile: (size: number) => (hasBrand(MARK[kind] ?? kind) ? <BrandTile k={MARK[kind] ?? kind} size={size} /> : <ConnectorTile kind={kind} size={size} />) }];
  });
  const agents = AGENTS.map(([id, note]) => {
    const t = BOT_TEMPLATES.find((x) => x.id === id)!;
    return { id: `agent:${id}`, name: t.name, note, agent: true, tile: (size: number) => <BotSigil id={t.id} name={t.name} size={size} avatar={templateAvatar(t.id)} /> };
  });
  return [...apps.slice(0, 10), ...agents];
}

/** Make the agents that were picked. The apps each need the person's own login, so they open one after another once there is a desktop. */
export async function addPicks(actions: Actions, picked: readonly Offer[]): Promise<void> {
  for (const o of picked.filter((x) => x.agent)) {
    const s = actions.store.getSnapshot();
    const t = BOT_TEMPLATES.find((x) => `agent:${x.id}` === o.id)!;
    await makeAgent(actions, { ...fromTemplate(t, s.skills, s.connectors), name: freeName(t.name, s.bots.map((b) => b.name)) }, { open: false });
  }
}
/** "Log in to Notion": a line that opens it in the Store, then the next one, until they are all there. */
export function finishApps(actions: Actions, apps: readonly Offer[], first = ''): void {
  const left = apps.filter((a) => !actions.store.getSnapshot().connectors.some((c) => c.kind === a.id));
  const next = left[0];
  const names = left.slice(0, 3).map((a) => a.name).join(', ');
  if (!next) {
    if (first) actions.store.toast('info', first);
    return;
  }
  actions.store.toast('info', `${first ? `${first}. ` : ''}Log in to ${names}${left.length > 3 ? ` and ${left.length - 3} more` : ''} to finish adding ${left.length === 1 ? 'it' : 'them'}`, {
    label: 'Log In',
    run: () => {
      actions.store.openApps({ filter: 'all', sheet: { kind: 'add', connectorKind: next.id } });
      const off = actions.store.subscribe(() => {
        if (!actions.store.getSnapshot().connectors.some((c) => c.kind === next.id)) return;
        off();
        if (left.length > 1) setTimeout(() => finishApps(actions, left.slice(1)), 1_500);
      });
    },
  });
}
