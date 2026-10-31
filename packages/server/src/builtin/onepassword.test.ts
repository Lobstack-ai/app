import { describe, expect, it } from 'vitest';
import { callTool, toolsFor } from './server.js';
import {
  describeItem,
  isServiceAccountToken,
  onePasswordTools,
  signInReason,
  wrapOnePasswordErrors,
  type OpClient,
  type OpItem,
} from './onepassword.js';

/*
 * The built-in 1Password server against a fake SDK client. The one rule
 * every test here guards: no field value, and no note, ever reaches the text
 * a model reads.
 */

const SECRET = 'hunter2-very-secret-value';
const NOTE = 'root key: AKIA-NOTE-SECRET';
const GENERATED = 'Gen3rated!Pa55word-xyz';
const TOKEN = 'ops_' + 'a'.repeat(60);

const ITEM: OpItem = {
  id: 'itm1',
  title: 'Stripe API',
  category: 'ApiCredentials',
  vaultId: 'v1',
  tags: ['billing'],
  websites: [{ url: 'https://dashboard.stripe.com' }],
  updatedAt: new Date('2026-09-01T00:00:00Z'),
  fields: [
    { id: 'username', title: 'username', fieldType: 'Text', value: 'ops@acme.test' },
    { id: 'credential', title: 'credential', fieldType: 'Concealed', value: SECRET },
    { id: 'f3', title: 'webhook secret', sectionId: 's1', fieldType: 'Concealed', value: '' },
  ],
  sections: [{ id: 's1', title: 'Webhooks' }],
  notes: NOTE,
};

function fakeClient() {
  const created: unknown[] = [];
  const client: OpClient = {
    vaults: {
      list: async () => [
        { id: 'v1', title: 'Engineering', activeItemCount: 2 },
        { id: 'v2', title: 'Infra', activeItemCount: 0 },
      ],
    },
    items: {
      list: async (vaultId) =>
        vaultId === 'v1'
          ? [
              { ...ITEM },
              { id: 'itm2', title: 'GitHub', category: 'Login', vaultId: 'v1', tags: [], websites: [{ url: 'https://github.com' }], state: 'active' },
              { id: 'itm3', title: 'Old thing', category: 'Login', vaultId: 'v1', state: 'archived' },
            ]
          : [],
      get: async (_v, id) => {
        if (id !== 'itm1') throw new Error('not found');
        return structuredClone(ITEM);
      },
      create: async (params) => {
        created.push(params);
        return { id: 'new1', title: params.title, category: params.category, vaultId: params.vaultId, fields: [] };
      },
    },
  };
  return { client, created };
}

const tools = (writes: boolean, client = fakeClient().client) =>
  onePasswordTools({ client: async () => client, generatePassword: async () => GENERATED, writes });

describe('1Password tools', () => {
  it('are read-only unless changes are allowed', () => {
    expect(tools(false).map((t) => t.name)).toEqual(['onepassword_list_vaults', 'onepassword_list_items', 'onepassword_describe_item']);
    expect(tools(false).every((t) => t.readOnly)).toBe(true);
    const w = tools(true);
    expect(w.map((t) => t.name)).toContain('onepassword_create_login');
    expect(w.find((t) => t.name === 'onepassword_create_login')?.readOnly).toBe(false);
  });

  it('lists vaults and items, skipping archived ones, with no values', async () => {
    const t = tools(false);
    const vaults = await callTool(t, 'onepassword_list_vaults', {});
    expect(vaults.content[0]!.text).toContain('Engineering');
    const items = await callTool(t, 'onepassword_list_items', { vault: 'engineering' });
    const text = items.content[0]!.text;
    expect(text).toContain('Stripe API');
    expect(text).not.toContain('Old thing');
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain(NOTE);
    const filtered = JSON.parse((await callTool(t, 'onepassword_list_items', { vault: 'v1', category: 'login' })).content[0]!.text);
    expect(filtered.items.map((i: { title: string }) => i.title)).toEqual(['GitHub']);
  });

  it('describes an item by labels, types and op:// references, never values or notes', async () => {
    const r = await callTool(tools(false), 'onepassword_describe_item', { vault: 'Engineering', item: 'stripe api' });
    const text = r.content[0]!.text;
    expect(r.isError).toBeUndefined();
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain('ops@acme.test');
    expect(text).not.toContain(NOTE);
    const d = JSON.parse(text);
    expect(d.hasNotes).toBe(true);
    expect(d.fields).toContainEqual({ label: 'credential', type: 'Concealed', filled: true, reference: 'op://v1/itm1/credential' });
    expect(d.fields).toContainEqual({ label: 'webhook secret', type: 'Concealed', section: 'Webhooks', filled: false, reference: 'op://v1/itm1/Webhooks/webhook secret' });
  });

  it('describeItem drops every value even when called directly', () => {
    const out = JSON.stringify(describeItem(ITEM, { id: 'v1', title: 'Engineering' }));
    expect(out).not.toContain(SECRET);
    expect(out).not.toContain(NOTE);
  });

  it('creates a login with a generated password it never returns', async () => {
    const { client, created } = fakeClient();
    const r = await callTool(tools(true, client), 'onepassword_create_login', {
      vault: 'Infra',
      title: 'Staging DB',
      username: 'app',
      website: 'https://db.staging.acme.test',
      length: 999,
    });
    expect(r.isError).toBeUndefined();
    expect(r.content[0]!.text).not.toContain(GENERATED);
    expect(JSON.parse(r.content[0]!.text).passwordReference).toBe('op://v2/new1/password');
    const p = created[0] as { vaultId: string; category: string; fields: Array<{ value: string }>; websites: unknown[] };
    expect(p).toMatchObject({ vaultId: 'v2', category: 'Login' });
    expect(p.fields.map((f) => f.value)).toEqual(['app', GENERATED]);
    expect(p.websites).toHaveLength(1);
  });

  it('says plainly which vaults exist when one is not found', async () => {
    const r = await callTool(tools(false), 'onepassword_list_items', { vault: 'Personal' });
    expect(r.isError).toBe(true);
    expect(r.content[0]!.text).toMatch(/cannot see a vault called "Personal".*Engineering, Infra/);
  });

  it('never lets an SDK message, or the token, through', async () => {
    const broken: OpClient = {
      ...fakeClient().client,
      vaults: { list: async () => { throw new Error(`boom with ${TOKEN} inside`); } },
    };
    const t = wrapOnePasswordErrors(tools(false, broken), TOKEN);
    const r = await callTool(t, 'onepassword_list_vaults', {});
    expect(r.isError).toBe(true);
    expect(r.content[0]!.text).not.toContain(TOKEN);
    expect(r.content[0]!.text).not.toContain('boom');
    expect(signInReason(new Error(`invalid token ${TOKEN}`), TOKEN)).toMatch(/did not accept the service account token/);
    expect(signInReason(new Error(`invalid token ${TOKEN}`), TOKEN)).not.toContain(TOKEN);
  });
});

describe('the onepassword built-in server', () => {
  it('needs a token, and offers the write tool only when asked', () => {
    expect(() => toolsFor('onepassword', {})).toThrow(/OP_SERVICE_ACCOUNT_TOKEN/);
    expect(toolsFor('onepassword', { OP_SERVICE_ACCOUNT_TOKEN: TOKEN }).map((t) => t.name)).not.toContain('onepassword_create_login');
    expect(toolsFor('onepassword', { OP_SERVICE_ACCOUNT_TOKEN: TOKEN, LOBSTACK_ONEPASSWORD_WRITES: '1' }).map((t) => t.name)).toContain(
      'onepassword_create_login',
    );
  });

  it('recognises a service account token', () => {
    expect(isServiceAccountToken(TOKEN)).toBe(true);
    expect(isServiceAccountToken('ops_short')).toBe(false);
    expect(isServiceAccountToken('sk_live_' + 'a'.repeat(60))).toBe(false);
  });
});
