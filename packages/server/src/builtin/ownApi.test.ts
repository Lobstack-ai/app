import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ebayTools } from './ebay.js';
import { facebookPagesTools, instagramTools } from './meta.js';
import { quickBooksTools, reportLines } from './quickbooks.js';
import { salesforceTools } from './salesforce.js';
import { callTool } from './server.js';
import type { BuiltinTool, HttpOptions } from './tool.js';

const TOKEN = 'secret-login-token-VALUE';
interface Sent {
  url: URL;
  init: RequestInit;
  body: string;
}
const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response => new Response(JSON.stringify(body), { status, headers });
function fake(answer: (r: Sent) => Response): HttpOptions & { sent: Sent[] } {
  const sent: Sent[] = [];
  return {
    sent,
    timeoutMs: 1000,
    fetch: async (input, init = {}) => {
      const r = { url: new URL(input), init, body: String(init.body ?? '') };
      sent.push(r);
      return answer(r);
    },
  };
}
const run = async (tools: BuiltinTool[], name: string, args: unknown = {}): Promise<{ text: string; failed: boolean }> => {
  const r = await callTool(tools, name, args);
  return { text: r.content[0]!.text, failed: r.isError === true };
};
const method = (s: Sent): string => s.init.method ?? 'GET';
const said: string[] = [];
beforeEach(() => void vi.spyOn(console, 'error').mockImplementation((...a) => void said.push(a.join(' '))));
afterEach(() => {
  expect(said.join('\n')).not.toContain(TOKEN);
  said.length = 0;
  vi.restoreAllMocks();
});

const ACME = 'https://acme.my.salesforce.com';

describe('every connector that calls an API itself', () => {
  const all = (http: HttpOptions): Record<string, BuiltinTool[]> => ({
    quickbooks: quickBooksTools({ token: TOKEN, company: '9130357992', http }),
    ebay: ebayTools({ token: TOKEN, http }),
    facebook: facebookPagesTools({ token: TOKEN, http }),
    instagram: instagramTools({ token: TOKEN, http }),
    salesforce: salesforceTools({ token: TOKEN, address: ACME, http }),
  });

  it('asks a person before anything that other people see, and nothing else', () => {
    const asks = Object.values(all(fake(() => json({})))).flat().filter((t) => !t.readOnly).map((t) => t.name);
    expect(asks.sort()).toEqual(['ebay_send_message', 'facebook_publish_post', 'facebook_reply_to_comment', 'instagram_publish', 'instagram_reply_to_comment', 'salesforce_create', 'salesforce_update']);
  });

  it('never shows the token, whatever the company says back', async () => {
    for (const status of [400, 401, 403, 429, 500]) {
      const http = fake(() => json({ error: { message: `bad ${TOKEN}`, code: 1 }, errors: [{ message: `bad ${TOKEN}` }], Fault: { Error: [{ Message: `bad ${TOKEN}`, code: '9' }] } }, status));
      const t = all(http);
      for (const [tools, name] of [[t.quickbooks, 'quickbooks_company'], [t.ebay, 'ebay_orders'], [t.facebook, 'facebook_pages'], [t.instagram, 'instagram_account'], [t.salesforce, 'salesforce_company']] as const) {
        const r = await run(tools!, name);
        expect(r.failed, `${name} ${status}`).toBe(true);
        expect(r.text, `${name} ${status}`).not.toContain(TOKEN);
        if (status === 401) expect(r.text, name).toMatch(/log in to .* again in the Store/);
      }
    }
    const down: HttpOptions = { timeoutMs: 1000, fetch: async () => Promise.reject(Object.assign(new Error(`https://x/?t=${TOKEN}`), { cause: { code: 'ENOTFOUND' } })) };
    expect((await run(all(down).ebay!, 'ebay_orders')).text).toBe('eBay did not answer: the host name did not resolve (offline?).');
  });
});

describe('QuickBooks', () => {
  const books = (http: HttpOptions, sandbox = false): BuiltinTool[] => quickBooksTools({ token: TOKEN, company: '9130357992', sandbox, http, now: () => new Date(2026, 11, 31, 12) });
  const REPORT = {
    Header: { ReportName: 'ProfitAndLoss', StartPeriod: '2026-01-01', EndPeriod: '2026-12-31', ReportBasis: 'Accrual', Currency: 'USD', Option: [{ Name: 'NoReportData', Value: 'false' }] },
    Columns: { Column: [{ ColTitle: '' }, { ColTitle: 'Total' }] },
    Rows: {
      Row: [
        { Header: { ColData: [{ value: 'Income' }, { value: '' }] }, Rows: { Row: [{ ColData: [{ value: 'Design' }, { value: '2250.00' }] }] }, Summary: { ColData: [{ value: 'Total Income' }, { value: '2250.00' }] }, type: 'Section' },
        { Summary: { ColData: [{ value: 'Net Income' }, { value: '1642.46' }] }, type: 'Section' },
      ],
    },
  };

  it('only ever reads: no tool sends anything but a GET', async () => {
    const http = fake((r) => json(r.url.pathname.includes('/reports/') ? REPORT : { QueryResponse: {}, CompanyInfo: {} }));
    for (const t of books(http)) await t.run({});
    expect(http.sent.length).toBeGreaterThanOrEqual(5);
    for (const s of http.sent) expect([method(s), s.url.host, s.url.pathname.startsWith('/v3/company/9130357992/')]).toEqual(['GET', 'quickbooks.api.intuit.com', true]);
  });

  it('asks a practice company at its own address', async () => {
    const http = fake(() => json({ CompanyInfo: { CompanyName: 'Sandbox Company' } }));
    expect((await run(books(http, true), 'quickbooks_company')).text).toContain('Sandbox Company');
    expect(http.sent[0]!.url.host).toBe('sandbox-quickbooks.api.intuit.com');
  });

  it('lays a report out as it is read, totals under their part', async () => {
    const http = fake(() => json(REPORT));
    const r = await run(books(http), 'quickbooks_profit_and_loss', { by_month: true });
    expect(r.text).toBe('ProfitAndLoss, 2026-01-01 to 2026-12-31, Accrual basis, USD\nIncome\n  Design: 2250.00\nTotal Income: 2250.00\nNet Income: 1642.46');
    expect(Object.fromEntries(http.sent[0]!.url.searchParams)).toEqual({ start_date: '2026-01-01', end_date: '2026-12-31', summarize_column_by: 'Month', minorversion: '75' });
    expect(reportLines({ Columns: { Column: [{ ColTitle: '' }, { ColTitle: 'Jan' }, { ColTitle: 'Feb' }] }, Rows: { Row: [{ ColData: [{ value: 'A' }, { value: '1' }, { value: '2' }] }] } })).toEqual(['Columns: Name | Jan | Feb', 'A: 1 | 2']);
  });

  it('finds what is overdue, and says how many there are in all', async () => {
    const http = fake((r) => json({ QueryResponse: /count/.test(r.url.searchParams.get('query')!) ? { totalCount: 41 } : { Invoice: [{ DocNumber: '1042', CustomerRef: { name: 'Acme' }, DueDate: '2026-11-01', Balance: 90, TotalAmt: 100 }] } }));
    const r = JSON.parse((await run(books(http), 'quickbooks_invoices', { status: 'overdue', days_overdue: 30 })).text);
    expect(r).toMatchObject({ showing: 1, of: 41, invoices: [{ number: '1042', customer: 'Acme', still_owed: 90 }] });
    expect(http.sent[0]!.url.searchParams.get('query')).toBe("select * from Invoice where Balance > '0' and DueDate <= '2026-12-01' orderby DueDate maxresults 25");
  });

  it('keeps a customer’s name inside its quotes', async () => {
    const http = fake(() => json({ QueryResponse: {} }));
    await run(books(http), 'quickbooks_invoices', { customer: "O'Neil\\' or Id > '0" });
    expect(http.sent[0]!.url.searchParams.get('query')).toBe("select Id, DisplayName from Customer where DisplayName like '%O\\'Neil\\\\\\' or Id > \\'0%' maxresults 30");
    expect(http.sent).toHaveLength(1);
  });

  it('refuses a date that is not one, and a range that runs backwards', async () => {
    const http = fake(() => json(REPORT));
    for (const a of [{ start_date: '2026-02-30' }, { start_date: 'January' }, { start_date: '2026-06-01', end_date: '2026-01-01' }]) expect((await run(books(http), 'quickbooks_cash_flow', a)).failed).toBe(true);
    expect(http.sent).toHaveLength(0);
  });

  it('gives Intuit’s own number for a failure, and logs that and no more', async () => {
    const http = fake(() => json({ Fault: { Error: [{ Message: 'Invalid query', Detail: 'Acme owes 90', code: '4000' }] } }, 400, { intuit_tid: '1-5f-ab' }));
    const r = await run(books(http), 'quickbooks_company');
    expect(r.text).toContain('1-5f-ab');
    expect(said).toEqual(['[lobstack-builtin] QuickBooks 400 code 4000 ref 1-5f-ab']);
  });

  it('will not start without a company', () => {
    expect(() => quickBooksTools({ token: TOKEN, company: '../x', http: fake(() => json({})) })).toThrow();
  });
});

describe('eBay', () => {
  it('shows an order without the buyer’s street, phone or email', async () => {
    const http = fake(() => json({ total: 1, orders: [{ orderId: '12-3', buyer: { username: 'sam' }, orderFulfillmentStatus: 'NOT_STARTED', pricingSummary: { total: { value: '20.00', currency: 'USD' } }, fulfillmentStartInstructions: [{ shippingStep: { shipTo: { fullName: 'Sam Buyer', email: 'sam@x.test', primaryPhone: { phoneNumber: '5551234' }, contactAddress: { addressLine1: '1 Elm St', city: 'Akron', stateOrProvince: 'OH', countryCode: 'US' } } } }], lineItems: [{ title: 'Lamp', quantity: 1 }] }] }));
    const r = await run(ebayTools({ token: TOKEN, http, now: () => new Date('2026-12-31T00:00:00Z') }), 'ebay_orders', { show: 'to_ship', days: 7 });
    expect(r.text).toContain('Akron, OH, US');
    expect(r.text).not.toMatch(/Elm|5551234|sam@x|Sam Buyer/);
    expect(http.sent[0]!.url.searchParams.get('filter')).toBe('creationdate:[2026-12-24T00:00:00.000Z..],orderfulfillmentstatus:{NOT_STARTED|IN_PROGRESS}');
  });

  it('reads listings out of the older call, and hears it say no with a 200', async () => {
    const xml = '<?xml version="1.0"?><R><Ack>Success</Ack><ActiveList><ItemArray><Item><ItemID>11</ItemID><Title>Lamp &amp; shade</Title><SellingStatus><CurrentPrice currencyID="USD">12.5</CurrentPrice></SellingStatus><QuantityAvailable>3</QuantityAvailable><WatchCount>4</WatchCount></Item><Item><ItemID>12</ItemID><Title>Cup</Title></Item></ItemArray><PaginationResult><TotalNumberOfEntries>9</TotalNumberOfEntries></PaginationResult></ActiveList></R>';
    const http = fake(() => new Response(xml));
    const r = JSON.parse((await run(ebayTools({ token: TOKEN, http }), 'ebay_listings')).text);
    expect(r).toEqual({ showing: 2, of: 9, listings: [{ item_id: '11', title: 'Lamp & shade', price: '12.5 USD', left: '3', watching: '4' }, { item_id: '12', title: 'Cup' }] });
    const no = fake(() => new Response('<R><Ack>Failure</Ack><Errors><LongMessage>The token is hard expired.</LongMessage><ErrorCode>932</ErrorCode></Errors></R>'));
    expect((await run(ebayTools({ token: TOKEN, http: no }), 'ebay_listings')).text).toMatch(/log in to eBay again/);
  });

  it('sends one message, to the conversation it was given', async () => {
    const http = fake(() => json({}));
    const tools = ebayTools({ token: TOKEN, http });
    for (const bad of [{ conversation_id: '../x y', text: 'hi' }, { conversation_id: '1', text: ' ' }, { conversation_id: '1', text: 'x'.repeat(2001) }]) expect((await run(tools, 'ebay_send_message', bad)).failed).toBe(true);
    expect(http.sent).toHaveLength(0);
    expect((await run(tools, 'ebay_send_message', { conversation_id: '77', text: 'It ships Monday.' })).text).toBe('Sent.');
    expect([method(http.sent[0]!), http.sent[0]!.url.pathname, JSON.parse(http.sent[0]!.body)]).toEqual(['POST', '/commerce/message/v1/send_message', { conversationId: '77', messageText: 'It ships Monday.' }]);
  });
});

describe('Facebook Pages', () => {
  const PAGE = { id: '100', name: 'Acme', access_token: 'page-key-VALUE', followers_count: 5 };
  it('acts as the Page with the Page’s own key, and shows it to nobody', async () => {
    const http = fake((r) => json(r.url.pathname.endsWith('/me/accounts') ? { data: [PAGE] } : { id: '100_1' }));
    const tools = facebookPagesTools({ token: TOKEN, http });
    expect((await run(tools, 'facebook_pages')).text).not.toContain('page-key');
    expect((await run(tools, 'facebook_publish_post', { page_id: '100', text: 'Hello' })).text).toContain('100_1');
    const sent = http.sent.at(-1)!;
    expect([method(sent), sent.url.pathname, (sent.init.headers as Record<string, string>).authorization]).toEqual(['POST', '/v27.0/100/feed', 'Bearer page-key-VALUE']);
    expect(http.sent.filter((s) => s.url.pathname.endsWith('/me/accounts'))).toHaveLength(1);
    const before = http.sent.length;
    expect((await run(tools, 'facebook_publish_post', { page_id: '999', text: 'Hello' })).failed).toBe(true);
    expect((await run(tools, 'facebook_publish_post', { page_id: '100', text: 'Hello', link: 'javascript:alert(1)' })).failed).toBe(true);
    expect(http.sent).toHaveLength(before);
  });

  it('keeps the numbers Meta still knows when one of them has been retired', async () => {
    const http = fake((r) => {
      if (r.url.pathname.endsWith('/me/accounts')) return json({ data: [PAGE] });
      const m = r.url.searchParams.get('metric')!;
      if (m.includes('page_media_view')) return json({ error: { code: 100, message: 'must be a valid insights metric' } }, 400);
      return json({ data: [{ name: m, values: [{ value: 7 }] }] });
    });
    const r = JSON.parse((await run(facebookPagesTools({ token: TOKEN, http }), 'facebook_page_results', { page_id: '100' })).text);
    expect(r).toEqual({ page_total_media_view_unique: 7, page_views_total: 7, page_post_engagements: 7, page_daily_follows_unique: 7 });
  });

  it('knows Meta’s “your log-in ended”, which comes as a 400', async () => {
    const http = fake(() => json({ error: { code: 190, message: 'Session has expired' } }, 400));
    expect((await run(facebookPagesTools({ token: TOKEN, http }), 'facebook_pages')).text).toMatch(/log in to Facebook again/);
  });
});

describe('Instagram', () => {
  const wait = async (): Promise<void> => undefined;
  it('publishes only once Instagram has the file', async () => {
    let asked = 0;
    const http = fake((r) => (r.url.pathname.endsWith('/me/media') ? json({ id: '55' }) : r.url.pathname.endsWith('/55') ? json({ status_code: ++asked < 3 ? 'IN_PROGRESS' : 'FINISHED' }) : json({ id: '99' })));
    const r = await run(instagramTools({ token: TOKEN, http, wait }), 'instagram_publish', { image_url: 'https://x.test/a.jpg', caption: 'Hi' });
    expect(JSON.parse(r.text)).toEqual({ posted: true, media_id: '99' });
    expect(http.sent.map((s) => s.url.pathname.replace('/v27.0', ''))).toEqual(['/me/media', '/55', '/55', '/55', '/me/media_publish']);
  });

  it('posts nothing when the file is no good, never arrives, or there are two', async () => {
    for (const status of ['ERROR', 'IN_PROGRESS']) {
      const http = fake((r) => json(r.url.pathname.endsWith('/me/media') ? { id: '55' } : { status_code: status }));
      const r = await run(instagramTools({ token: TOKEN, http, wait }), 'instagram_publish', { video_url: 'https://x.test/a.mp4' });
      expect(r.text).toContain('nothing was posted');
      expect(http.sent.some((s) => s.url.pathname.endsWith('media_publish'))).toBe(false);
    }
    const http = fake(() => json({}));
    for (const a of [{}, { image_url: 'https://x.test/a.jpg', video_url: 'https://x.test/a.mp4' }, { image_url: 'http://x.test/a.jpg' }, { image_url: 'https://x.test/a.jpg', caption: 'x'.repeat(2201) }]) expect((await run(instagramTools({ token: TOKEN, http, wait }), 'instagram_publish', a)).failed).toBe(true);
    expect(http.sent).toHaveLength(0);
  });
});

describe('Salesforce', () => {
  it('sends the log-in to the customer’s own address and nowhere else', async () => {
    const http = fake(() => json({ records: [{ attributes: { type: 'Organization' }, Name: 'Acme', OrganizationType: 'Developer Edition', IsSandbox: false }] }));
    expect(JSON.parse((await run(salesforceTools({ token: TOKEN, address: ACME, http }), 'salesforce_company')).text)).toEqual({ name: 'Acme', edition: 'Developer Edition' });
    expect(http.sent[0]!.url.origin).toBe(ACME);
    for (const address of ['', 'http://acme.my.salesforce.com', 'https://salesforce.com.evil.test', `${ACME}/x`, 'https://acme.my.salesforce.com@evil.test']) expect(() => salesforceTools({ token: TOKEN, address, http }), address).toThrow();
  });

  it('asks a question only as a question', async () => {
    const http = fake(() => json({ totalSize: 3, records: [{ attributes: {}, Name: 'Big deal', Amount: 5, Account: { attributes: {}, Name: 'Acme' }, Description: null }] }));
    const tools = salesforceTools({ token: TOKEN, address: ACME, http });
    for (const soql of ['DELETE FROM Account', 'update x', "SELECT Id FROM Account FOR UPDATE", 'SELECT Id FROM Account\nfor  view']) expect((await run(tools, 'salesforce_query', { soql })).failed, soql).toBe(true);
    expect(http.sent).toHaveLength(0);
    const r = await run(tools, 'salesforce_query', { soql: "SELECT Name FROM Opportunity WHERE Name = 'Gift for update'" });
    expect(JSON.parse(r.text)).toEqual({ showing: 1, of: 3, records: [{ Name: 'Big deal', Amount: 5, Account: { Name: 'Acme' } }] });
    expect(method(http.sent[0]!)).toBe('GET');
  });

  it('looks for a word as it was typed', async () => {
    const http = fake(() => json({ searchRecords: [{ attributes: { type: 'Lead' }, Name: 'Dana' }] }));
    expect((await run(salesforceTools({ token: TOKEN, address: ACME, http }), 'salesforce_search', { words: 'a* OR "b"' })).text).toContain('"kind": "Lead"');
    expect(JSON.parse(http.sent[0]!.body).q).toBe('a\\* OR \\"b\\"');
  });

  it('changes the one record it was given, and only plain fields', async () => {
    const http = fake(() => new Response(null, { status: 204 }));
    const tools = salesforceTools({ token: TOKEN, address: ACME, http });
    for (const bad of [{ kind: 'Case/../x', record_id: '500000000000001', fields: { A: 1 } }, { kind: 'Case', record_id: '5', fields: { A: 1 } }, { kind: 'Case', record_id: '500000000000001', fields: {} }, { kind: 'Case', record_id: '500000000000001', fields: { Owner: { Name: 'x' } } }]) expect((await run(tools, 'salesforce_update', bad)).failed).toBe(true);
    expect(http.sent).toHaveLength(0);
    expect((await run(tools, 'salesforce_update', { kind: 'Case', record_id: '500000000000001', fields: { Status: 'Closed' } })).failed).toBe(false);
    expect([method(http.sent[0]!), http.sent[0]!.url.pathname, http.sent[0]!.body]).toEqual(['PATCH', '/services/data/v62.0/sobjects/Case/500000000000001', '{"Status":"Closed"}']);
  });
});
