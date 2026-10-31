import { ToolError, intArg, str, type BuiltinTool } from './tool.js';

/*
 * 1PASSWORD, THROUGH A SERVICE ACCOUNT. NO DESKTOP APP.
 *
 * The connector used to run 1Password's own `1password-mcp`, which only
 * exists inside the 1Password desktop app. This one needs nothing installed:
 * a 1Password service account token (made at 1password.com, scoped to the
 * vaults you choose) and 1Password's official JavaScript SDK, which talks to
 * 1Password directly.
 *
 * THE MODEL NEVER SEES A SECRET. 1Password's position is that secrets should
 * not pass through a model, and this server keeps to it by construction:
 *
 *   - Listing and describing return titles, categories, tags, websites, field
 *     LABELS and field types, and an `op://` reference per field. Never a
 *     field's value, never notes (people keep keys in notes).
 *   - Creating a login generates its password inside this process, stores it
 *     in 1Password, and returns only the item's `op://` reference.
 *   - There is no tool that reads a value. A field's value is dropped the
 *     moment an item is fetched, before anything is formatted.
 *
 * Read-only unless "Allow changes" is on (the `writes` toggle, passed as
 * LOBSTACK_ONEPASSWORD_WRITES=1). With it on, creating an item is a write,
 * which asks a person first. Nothing here deletes, archives, shares or edits.
 *
 * What a service account can reach is 1Password's to decide: only the vaults
 * it was granted, never a Personal, Private or Employee vault.
 */

/* ------------------------------------------------------------------ */
/* The slice of the SDK this uses. Small, so tests can stand in for it. */
/* ------------------------------------------------------------------ */

export interface OpVault {
  id: string;
  title: string;
  description?: string;
  activeItemCount?: number;
  updatedAt?: Date | string;
}

export interface OpItemOverview {
  id: string;
  title: string;
  category: string;
  vaultId: string;
  tags?: string[];
  websites?: Array<{ url: string }>;
  updatedAt?: Date | string;
  state?: string;
}

export interface OpField {
  id: string;
  title: string;
  sectionId?: string;
  fieldType: string;
  value?: string;
}

export interface OpItem extends OpItemOverview {
  fields: OpField[];
  sections?: Array<{ id: string; title: string }>;
  notes?: string;
}

export interface OpClient {
  vaults: { list(): Promise<OpVault[]> };
  items: {
    list(vaultId: string): Promise<OpItemOverview[]>;
    get(vaultId: string, itemId: string): Promise<OpItem>;
    create(params: {
      category: string;
      vaultId: string;
      title: string;
      fields?: Array<{ id: string; title: string; fieldType: string; value: string; sectionId?: string }>;
      tags?: string[];
      websites?: Array<{ url: string; label: string; autofillBehavior: string }>;
    }): Promise<OpItem>;
  };
}

export interface OnePasswordOptions {
  /** Made once, on the first call: the SDK loads a WebAssembly core and signs in. */
  client: () => Promise<OpClient>;
  /** Makes a password. Never returned to the model. */
  generatePassword: (length: number) => Promise<string>;
  writes: boolean;
}

export { isServiceAccountToken } from './onepassword-token.js';

/* ------------------------------------------------------------------ */
/* The real client, loaded only when a 1Password connector runs.       */
/* ------------------------------------------------------------------ */

export interface SdkEnv {
  token: string;
  version: string;
}

/**
 * The SDK, imported on first use so the other built-in servers never load its
 * 14 MB WebAssembly core. In a packaged build it sits in node_modules beside
 * builtin-server.mjs (scripts/package-daemon.mjs).
 */
export function sdkClient({ token, version }: SdkEnv): () => Promise<OpClient> {
  let made: Promise<OpClient> | null = null;
  return () => {
    made ??= (async () => {
      const sdk = await import('@1password/sdk');
      const client = await sdk.createClient({ auth: token, integrationName: 'Lobstack', integrationVersion: version });
      return client as unknown as OpClient;
    })().catch((err: unknown) => {
      made = null;
      throw new ToolError(signInReason(err, token));
    });
    return made;
  };
}

/** 1Password's own generator, from the SDK: random, with digits and symbols. */
export async function sdkGeneratePassword(length: number): Promise<string> {
  const sdk = await import('@1password/sdk');
  return sdk.Secrets.generatePassword({ type: 'Random', parameters: { includeDigits: true, includeSymbols: true, length } }).password;
}

/** Why signing in failed, in words. Never the token, never a raw SDK message that might quote it. */
export function signInReason(err: unknown, token: string): string {
  const raw = err instanceof Error ? err.message : String(err);
  const msg = token ? raw.split(token).join('[token]') : raw;
  if (/invalid|unauthori[sz]ed|signature|malformed|decode/i.test(msg)) {
    return '1Password did not accept the service account token. Copy it again from the service account in 1Password, then reconnect.';
  }
  if (/rate.?limit|too many/i.test(msg)) return '1Password is rate-limiting this service account. Try again in a minute.';
  if (/network|fetch|ENOTFOUND|ECONN|timed? ?out/i.test(msg)) return 'Could not reach 1Password (offline?).';
  return 'Could not sign in to 1Password with the service account token.';
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const day = (d: Date | string | undefined): string | null => {
  if (!d) return null;
  const t = d instanceof Date ? d : new Date(d);
  return Number.isNaN(t.getTime()) ? null : t.toISOString().slice(0, 10);
};

/** A path segment in an `op://` reference: ids are always safe; titles may need quoting. */
const ref = (...parts: string[]): string => `op://${parts.map((p) => (/[/\\"]/.test(p) ? p.replace(/[/\\"]/g, '') : p)).join('/')}`;

async function findVault(client: OpClient, wanted: string): Promise<OpVault> {
  const w = wanted.trim();
  if (!w) throw new ToolError('Name a vault, by its title or id. onepassword_list_vaults lists them.');
  const vaults = await client.vaults.list();
  const exact = vaults.find((v) => v.id === w) ?? vaults.find((v) => v.title.toLowerCase() === w.toLowerCase());
  if (exact) return exact;
  const loose = vaults.filter((v) => v.title.toLowerCase().includes(w.toLowerCase()));
  if (loose.length === 1) return loose[0]!;
  const names = vaults.map((v) => v.title).join(', ') || 'none';
  throw new ToolError(
    loose.length > 1
      ? `"${w}" matches more than one vault: ${loose.map((v) => v.title).join(', ')}. Use the exact title or the id.`
      : `This service account cannot see a vault called "${w}". Vaults it can see: ${names}.`,
  );
}

async function findItem(client: OpClient, vault: OpVault, wanted: string): Promise<OpItemOverview> {
  const w = wanted.trim();
  if (!w) throw new ToolError('Name an item, by its title or id.');
  const items = await client.items.list(vault.id);
  const byId = items.find((i) => i.id === w);
  if (byId) return byId;
  const exact = items.filter((i) => i.title.toLowerCase() === w.toLowerCase());
  if (exact.length === 1) return exact[0]!;
  if (exact.length > 1) {
    throw new ToolError(`More than one item in ${vault.title} is called "${w}". Use its id: ${exact.map((i) => i.id).join(', ')}.`);
  }
  const loose = items.filter((i) => i.title.toLowerCase().includes(w.toLowerCase()));
  if (loose.length === 1) return loose[0]!;
  throw new ToolError(
    loose.length > 1
      ? `"${w}" matches ${loose.length} items in ${vault.title}, e.g. ${loose.slice(0, 5).map((i) => i.title).join(', ')}. Be more exact.`
      : `There is no item called "${w}" in ${vault.title}.`,
  );
}

/** An item as the model may see it: everything but values and notes. */
export function describeItem(item: OpItem, vault: OpVault): Record<string, unknown> {
  const sections = new Map((item.sections ?? []).map((s) => [s.id, s.title]));
  return {
    id: item.id,
    title: item.title,
    category: item.category,
    vault: vault.title,
    tags: item.tags ?? [],
    websites: (item.websites ?? []).map((w) => w.url),
    updated: day(item.updatedAt),
    hasNotes: Boolean(item.notes && item.notes.trim()),
    fields: item.fields.map((f) => {
      const section = f.sectionId ? sections.get(f.sectionId) : undefined;
      return {
        label: f.title || f.id,
        type: f.fieldType,
        ...(section ? { section } : {}),
        // An empty field is worth knowing about; its contents are not.
        filled: Boolean(f.value),
        reference: section ? ref(vault.id, item.id, section, f.title || f.id) : ref(vault.id, item.id, f.title || f.id),
      };
    }),
  };
}

/* ------------------------------------------------------------------ */
/* Tools                                                               */
/* ------------------------------------------------------------------ */

const CREATE_CATEGORIES = ['Login', 'Password', 'ApiCredentials'] as const;

export function onePasswordTools(opts: OnePasswordOptions): BuiltinTool[] {
  const tools: BuiltinTool[] = [
    {
      name: 'onepassword_list_vaults',
      description:
        'List the 1Password vaults this connection can see, with how many items each holds. ' +
        'Only vaults the service account was granted appear.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      readOnly: true,
      run: async () => {
        const client = await opts.client();
        const vaults = await client.vaults.list();
        return JSON.stringify(
          vaults.map((v) => ({ id: v.id, title: v.title, description: v.description || undefined, items: v.activeItemCount, updated: day(v.updatedAt) })),
          null,
          2,
        );
      },
    },
    {
      name: 'onepassword_list_items',
      description:
        'List items in a 1Password vault: title, category, tags, websites and when each was last changed. ' +
        'Never returns a password or any other field value. Filter by words in the title, a tag or a category.',
      inputSchema: {
        type: 'object',
        properties: {
          vault: { type: 'string', description: 'The vault, by title or id.' },
          query: { type: 'string', description: 'Words to match in the title or a website.' },
          tag: { type: 'string' },
          category: { type: 'string', description: 'e.g. Login, ApiCredentials, SecureNote, Database, Server.' },
          limit: { type: 'number', description: 'At most this many (default 50, max 200).' },
        },
        required: ['vault'],
        additionalProperties: false,
      },
      readOnly: true,
      run: async (args) => {
        const client = await opts.client();
        const vault = await findVault(client, str(args.vault));
        const q = str(args.query).toLowerCase();
        const tag = str(args.tag).toLowerCase();
        const cat = str(args.category).toLowerCase();
        const limit = intArg(args.limit, 50, 1, 200);
        const all = (await client.items.list(vault.id)).filter((i) => i.state !== 'archived');
        const hits = all.filter(
          (i) =>
            (!q || i.title.toLowerCase().includes(q) || (i.websites ?? []).some((w) => w.url.toLowerCase().includes(q))) &&
            (!tag || (i.tags ?? []).some((t) => t.toLowerCase() === tag)) &&
            (!cat || i.category.toLowerCase() === cat),
        );
        return JSON.stringify(
          {
            vault: vault.title,
            matched: hits.length,
            ...(hits.length > limit ? { shown: limit } : {}),
            items: hits.slice(0, limit).map((i) => ({
              id: i.id,
              title: i.title,
              category: i.category,
              tags: i.tags ?? [],
              websites: (i.websites ?? []).map((w) => w.url),
              updated: day(i.updatedAt),
            })),
          },
          null,
          2,
        );
      },
    },
    {
      name: 'onepassword_describe_item',
      description:
        'What one 1Password item holds, without its secrets: each field’s label, type, whether it is filled, and an ' +
        'op:// reference to it. Use the reference in config or a secrets manager instead of the value. ' +
        'Notes are never shown.',
      inputSchema: {
        type: 'object',
        properties: {
          vault: { type: 'string', description: 'The vault, by title or id.' },
          item: { type: 'string', description: 'The item, by title or id.' },
        },
        required: ['vault', 'item'],
        additionalProperties: false,
      },
      readOnly: true,
      run: async (args) => {
        const client = await opts.client();
        const vault = await findVault(client, str(args.vault));
        const found = await findItem(client, vault, str(args.item));
        const item = await client.items.get(vault.id, found.id);
        return JSON.stringify(describeItem(item, vault), null, 2);
      },
    },
  ];

  if (opts.writes) {
    tools.push({
      name: 'onepassword_create_login',
      description:
        'Save a new login in a 1Password vault with a strong password 1Password generates. The password is never ' +
        'shown to you: you get the item and an op:// reference to its password. Use it when setting up an account ' +
        'or a service that needs a credential. Asks the person first.',
      inputSchema: {
        type: 'object',
        properties: {
          vault: { type: 'string', description: 'The vault, by title or id.' },
          title: { type: 'string' },
          username: { type: 'string' },
          website: { type: 'string', description: 'The sign-in address, e.g. https://example.com/login.' },
          category: { type: 'string', enum: [...CREATE_CATEGORIES], description: 'Login (default), Password or ApiCredentials.' },
          length: { type: 'number', description: 'Password length (default 24, 12 to 64).' },
          tags: { type: 'array', items: { type: 'string' } },
        },
        required: ['vault', 'title'],
        additionalProperties: false,
      },
      readOnly: false,
      run: async (args) => {
        const title = str(args.title);
        if (!title) throw new ToolError('Give the new item a title.');
        const category = (CREATE_CATEGORIES as readonly string[]).includes(str(args.category)) ? str(args.category) : 'Login';
        const username = str(args.username);
        const website = str(args.website);
        if (website && !/^https?:\/\//i.test(website)) throw new ToolError('The website must start with https:// or http://.');
        const tags = Array.isArray(args.tags) ? args.tags.map(str).filter(Boolean).slice(0, 20) : [];
        const length = intArg(args.length, 24, 12, 64);

        const client = await opts.client();
        const vault = await findVault(client, str(args.vault));
        const secretKind = category === 'ApiCredentials' ? 'credential' : 'password';
        const fields: Array<{ id: string; title: string; fieldType: string; value: string }> = [];
        if (username) fields.push({ id: 'username', title: 'username', fieldType: 'Text', value: username });
        fields.push({ id: secretKind, title: secretKind, fieldType: 'Concealed', value: await opts.generatePassword(length) });

        const made = await client.items.create({
          category,
          vaultId: vault.id,
          title,
          fields,
          ...(tags.length ? { tags } : {}),
          ...(website && category === 'Login' ? { websites: [{ url: website, label: 'website', autofillBehavior: 'AnywhereOnWebsite' }] } : {}),
        });
        return JSON.stringify(
          {
            created: { id: made.id, title: made.title, category: made.category, vault: vault.title },
            [`${secretKind}Reference`]: ref(vault.id, made.id, secretKind),
            note: `The ${secretKind} was generated and stored in 1Password. It is not shown here; use the reference.`,
          },
          null,
          2,
        );
      },
    });
  }
  return tools;
}

/** Turns an SDK failure on a tool call into a sentence, never the raw message. */
export function wrapOnePasswordErrors(tools: BuiltinTool[], token: string): BuiltinTool[] {
  return tools.map((t) => ({
    ...t,
    run: async (args) => {
      try {
        return await t.run(args);
      } catch (err) {
        if (err instanceof ToolError) throw err;
        const raw = err instanceof Error ? err.message : String(err);
        const msg = token ? raw.split(token).join('[token]') : raw;
        if (/rate.?limit|too many/i.test(msg)) throw new ToolError('1Password is rate-limiting this service account. Try again in a minute.');
        if (/permission|forbidden|not authori[sz]ed|access/i.test(msg)) {
          throw new ToolError('This service account is not allowed to do that in this vault. Grant it access in 1Password.');
        }
        if (/not found/i.test(msg)) throw new ToolError('1Password could not find that.');
        throw new ToolError(`1Password refused: ${t.name} failed.`);
      }
    },
  }));
}
