import { ToolError, str, type BuiltinTool, type HttpOptions } from './tool.js';
import { idArg, limitArg, list, obj, rest, show, text, trim } from './rest.js';

/*
 * SALESFORCE, through its ordinary API.
 *
 * Its own server for AI apps takes new ones only when each customer registers
 * them and copies keys over, which nobody using Lobstack should have to do. The
 * API answers as the person who logged in, so it shows and changes only what
 * their Salesforce account may. Reading runs by itself; making or changing a
 * record asks. Nothing here deletes.
 */
const VERSION = 'v62.0';
const NAME = /^[A-Za-z]\w{0,79}$/;
const ID = /^[A-Za-z0-9]{15}(?:[A-Za-z0-9]{3})?$/;

/** The customer's own address, and nobody else's: the token is sent there. */
export const isSalesforceAddress = (s: string): boolean => /^https:\/\/([a-z0-9-]+\.)+salesforce\.com$/.test(s);

/** A record without the plumbing Salesforce puts in each one. */
function plain(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(plain);
  if (!v || typeof v !== 'object') return v;
  const o = v as Record<string, unknown>;
  if (Array.isArray(o.records)) return plain(o.records);
  return Object.fromEntries(Object.entries(o).filter(([k, x]) => k !== 'attributes' && x !== null).map(([k, x]) => [k, plain(x)]));
}

export function salesforceTools({ token, address, http }: { token: string; address: string; http: HttpOptions }): BuiltinTool[] {
  if (!isSalesforceAddress(address)) throw new Error('Salesforce: no address.');
  const api = rest({
    name: 'Salesforce',
    token,
    http,
    said: (body) => {
      const e = list(body)[0] ?? {};
      return { text: text(e.message), ...(e.errorCode !== undefined ? { code: text(e.errorCode) } : {}) };
    },
  });
  const base = `${address}/services/data/${VERSION}`;
  const query = async (soql: string): Promise<Record<string, unknown>> => obj(await api.ask(`${base}/query?${new URLSearchParams({ q: soql })}`));
  const kind = { type: 'string', description: 'The kind of record by its API name, like Account, Contact, Lead, Opportunity, Case or Task.' };
  const fields = { type: 'object', description: 'Field API names and their values, like {"StageName": "Closed Won"}. See salesforce_fields.' };
  const write = (method: string, v: unknown): { method: string; headers: Record<string, string>; body: string } => {
    const f = obj(v);
    const names = Object.keys(f);
    if (names.length === 0) throw new ToolError('Say which fields to set.');
    for (const n of names) if (!NAME.test(n) || (f[n] !== null && typeof f[n] === 'object')) throw new ToolError(`“${n.slice(0, 80)}” isn’t a field with a plain value.`);
    return { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(f) };
  };
  return [
    {
      name: 'salesforce_company',
      description: 'Which Salesforce company is connected.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      readOnly: true,
      async run() {
        const o = list((await query('SELECT Name, OrganizationType, IsSandbox FROM Organization LIMIT 1')).records)[0] ?? {};
        return show(trim({ name: text(o.Name), edition: text(o.OrganizationType), practice_company: o.IsSandbox === true ? true : undefined }));
      },
    },
    {
      name: 'salesforce_search',
      description: 'Find accounts, contacts, leads, opportunities and cases in Salesforce by a word: a name, an email, a company.',
      inputSchema: { type: 'object', properties: { words: { type: 'string', description: 'What to look for, at least two letters.' }, limit: { type: 'integer', description: 'How many at most, up to 100. 25 if left out.' } }, required: ['words'], additionalProperties: false },
      readOnly: true,
      async run(a) {
        const q = str(a.words).slice(0, 200);
        if (q.length < 2) throw new ToolError('Give at least two letters to look for.');
        // Salesforce reads these as part of a search, not of the word.
        const safe = q.replace(/[?&|!{}[\]()^~*:\\"'+-]/g, (c) => `\\${c}`);
        const r = obj(
          await api.ask(`${base}/parameterizedSearch`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              q: safe,
              overallLimit: limitArg(a.limit),
              sobjects: [
                { name: 'Account', fields: ['Id', 'Name', 'Industry', 'Website'] },
                { name: 'Contact', fields: ['Id', 'Name', 'Title', 'Email', 'Account.Name'] },
                { name: 'Lead', fields: ['Id', 'Name', 'Company', 'Status', 'Email'] },
                { name: 'Opportunity', fields: ['Id', 'Name', 'StageName', 'Amount', 'CloseDate'] },
                { name: 'Case', fields: ['Id', 'CaseNumber', 'Subject', 'Status'] },
              ],
            }),
          }),
        );
        const found = list(r.searchRecords).map((x) => ({ kind: text(obj(x.attributes).type), ...(plain(x) as Record<string, unknown>) }));
        return found.length === 0 ? `Nothing in Salesforce matches “${q}”.` : show(found);
      },
    },
    {
      name: 'salesforce_query',
      description: 'Ask Salesforce with SOQL, for lists and counts. It only reads. Example: SELECT Name, Amount, CloseDate FROM Opportunity WHERE CloseDate = THIS_MONTH AND IsClosed = false ORDER BY CloseDate LIMIT 50. Dates can be THIS_WEEK, LAST_MONTH or LAST_N_DAYS:30.',
      inputSchema: { type: 'object', properties: { soql: { type: 'string', description: 'One SELECT, with a LIMIT of 200 or less.' } }, required: ['soql'], additionalProperties: false },
      readOnly: true,
      async run(a) {
        const soql = str(a.soql).replace(/;\s*$/, '');
        if (!/^select\s/i.test(soql) || soql.length > 10_000) throw new ToolError('That must be one SELECT.');
        // FOR UPDATE locks records for everybody else, and FOR VIEW marks them as looked at.
        if (/\sfor\s+(update|view|reference)\b/i.test(soql.replace(/'(?:\\.|[^'\\])*'/g, "''"))) throw new ToolError('Leave out FOR UPDATE, FOR VIEW and FOR REFERENCE. This only reads.');
        const r = await query(soql);
        const rows = list(r.records);
        const total = typeof r.totalSize === 'number' ? r.totalSize : rows.length;
        if (rows.length === 0) return total > 0 ? `${total} records match.` : 'Nothing matches.';
        return show({ showing: Math.min(rows.length, 200), of: total, records: plain(rows.slice(0, 200)) });
      },
    },
    {
      name: 'salesforce_fields',
      description: 'The fields one kind of Salesforce record has, with the choices of a pick list. Use it before a query or a change when a field’s name isn’t certain: each company adds its own.',
      inputSchema: { type: 'object', properties: { kind }, required: ['kind'], additionalProperties: false },
      readOnly: true,
      async run(a) {
        const d = obj(await api.ask(`${base}/sobjects/${idArg(a.kind, 'kind', NAME)}/describe`));
        return show(
          list(d.fields).map((f) =>
            trim({
              name: text(f.name),
              label: text(f.label),
              type: text(f.type),
              choices: list(f.picklistValues).filter((p) => p.active !== false).slice(0, 40).map((p) => text(p.value)),
              read_only: f.updateable === false ? true : undefined,
              needed: f.nillable === false && f.createable === true && f.defaultedOnCreate !== true ? true : undefined,
            }),
          ),
        );
      },
    },
    {
      name: 'salesforce_create',
      description: 'Make a new record in Salesforce.',
      inputSchema: { type: 'object', properties: { kind, fields }, required: ['kind', 'fields'], additionalProperties: false },
      readOnly: false,
      async run(a) {
        const k = idArg(a.kind, 'kind', NAME);
        const r = obj(await api.ask(`${base}/sobjects/${k}`, write('POST', a.fields)));
        return show({ made: k, id: text(r.id) });
      },
    },
    {
      name: 'salesforce_update',
      description: 'Change fields on one Salesforce record. Only the fields given change.',
      inputSchema: { type: 'object', properties: { kind, record_id: { type: 'string', description: 'The record’s Id, 15 or 18 characters.' }, fields }, required: ['kind', 'record_id', 'fields'], additionalProperties: false },
      readOnly: false,
      async run(a) {
        const k = idArg(a.kind, 'kind', NAME);
        const id = idArg(a.record_id, 'record_id', ID);
        await api.ask(`${base}/sobjects/${k}/${id}`, write('PATCH', a.fields));
        return show({ changed: k, id });
      },
    },
  ];
}
