import { ToolError, str, type BuiltinTool, type HttpOptions } from './tool.js';
import { dayArg, limitArg, list, obj, rest, show, text, today, trim } from './rest.js';

/*
 * QUICKBOOKS ONLINE, READING ONLY.
 *
 * Intuit's own server for AI apps lets in only the partners it picks, so this
 * asks its Accounting API. The permission Intuit gives is for all of accounting
 * (it has no smaller one); nothing here sends anything but a GET, so the books
 * can be read and never changed.
 */

/** The API version whose answers these tools read. Intuit retired everything under 75. */
const MINOR = '75';

export interface QuickBooksOptions {
  token: string;
  /** Intuit's number for the company. */
  company: string;
  sandbox?: boolean;
  http: HttpOptions;
  now?: () => Date;
}

/** One line for each row of a report, set in by how deep it sits. */
export function reportLines(report: unknown): string[] {
  const r = obj(report);
  const columns = list(obj(r.Columns).Column).map((c) => text(c.ColTitle));
  const lines: string[] = [];
  const line = (cells: unknown, depth: number): void => {
    const [first = '', ...rest_] = list(cells).map((c) => text(c.value));
    if (first || rest_.some(Boolean)) lines.push(`${'  '.repeat(depth)}${first || '(no name)'}${rest_.some(Boolean) ? `: ${rest_.join(' | ')}` : ''}`);
  };
  const walk = (rows: unknown, depth: number): void => {
    for (const row of list(obj(rows).Row)) {
      if (row.Header) line(obj(row.Header).ColData, depth);
      if (row.ColData) line(row.ColData, depth);
      if (row.Rows) walk(row.Rows, depth + 1);
      if (row.Summary) line(obj(row.Summary).ColData, depth);
    }
  };
  walk(r.Rows, 0);
  const named = columns.slice(1).filter(Boolean);
  return lines.length > 0 && named.length > 1 ? [`Columns: ${columns.map((c) => c || 'Name').join(' | ')}`, ...lines] : lines;
}

const MAX_LINES = 400;
function reportText(report: unknown): string {
  const h = obj(obj(report).Header);
  const empty = list(h.Option).some((o) => o.Name === 'NoReportData' && o.Value === 'true');
  const lines = reportLines(report);
  const head = [
    text(h.ReportName) || 'Report',
    h.StartPeriod ? `${text(h.StartPeriod)} to ${text(h.EndPeriod)}` : '',
    h.ReportBasis ? `${text(h.ReportBasis)} basis` : '',
    text(h.Currency),
  ]
    .filter(Boolean)
    .join(', ');
  if (empty || lines.length === 0) return `${head}\nQuickBooks has nothing for these dates.`;
  const cut = lines.length > MAX_LINES ? [`… ${lines.length - MAX_LINES} more lines. Ask for fewer days to see them.`] : [];
  return [head, ...lines.slice(0, MAX_LINES), ...cut].join('\n');
}

/** Words inside a QuickBooks query: a quote or a backslash would end them. */
const quoted = (s: string): string => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

const DATES = {
  start_date: { type: 'string', description: 'First day, as YYYY-MM-DD. The start of this year if left out.' },
  end_date: { type: 'string', description: 'Last day, as YYYY-MM-DD. Today if left out.' },
};

export function quickBooksTools(o: QuickBooksOptions): BuiltinTool[] {
  if (!/^\d{5,30}$/.test(o.company)) throw new Error('QuickBooks: no company.');
  const api = rest({
    name: 'QuickBooks',
    token: o.token,
    http: o.http,
    trace: 'intuit_tid',
    said: (body) => {
      const f = list(obj(obj(body).Fault).Error)[0] ?? {};
      return { text: [text(f.Message), text(f.Detail)].filter(Boolean).join('. '), ...(f.code !== undefined ? { code: text(f.code) } : {}) };
    },
  });
  const base = `https://${o.sandbox ? 'sandbox-quickbooks' : 'quickbooks'}.api.intuit.com/v3/company/${o.company}`;
  const get = (path: string, params: Record<string, string>): Promise<unknown> =>
    api.ask(`${base}/${path}?${new URLSearchParams({ ...params, minorversion: MINOR })}`);
  const query = async (q: string): Promise<Record<string, unknown>> => obj(obj(await get('query', { query: q })).QueryResponse);
  const now = (): string => today(o.now?.());
  const dates = (a: Record<string, unknown>): { start_date: string; end_date: string } => {
    const end_date = dayArg(a.end_date, now(), 'end_date');
    const start_date = dayArg(a.start_date, `${end_date.slice(0, 4)}-01-01`, 'start_date');
    if (start_date > end_date) throw new ToolError('start_date is after end_date.');
    return { start_date, end_date };
  };
  const report = (name: string, title: string, description: string): BuiltinTool => ({
    name: title,
    description,
    inputSchema: {
      type: 'object',
      properties: {
        ...DATES,
        by_month: { type: 'boolean', description: 'One column for each month, to compare them.' },
        accounting_method: { type: 'string', enum: ['Cash', 'Accrual'], description: 'The company’s own setting if left out.' },
      },
      additionalProperties: false,
    },
    readOnly: true,
    async run(a) {
      const method = str(a.accounting_method);
      if (method && method !== 'Cash' && method !== 'Accrual') throw new ToolError('accounting_method must be Cash or Accrual.');
      return reportText(
        await get(`reports/${name}`, { ...dates(a), ...(a.by_month === true ? { summarize_column_by: 'Month' } : {}), ...(method ? { accounting_method: method } : {}) }),
      );
    },
  });

  return [
    {
      name: 'quickbooks_company',
      description: 'Which QuickBooks company is connected: its name, country and when its year starts.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      readOnly: true,
      async run() {
        const c = obj(obj(await get(`companyinfo/${o.company}`, {})).CompanyInfo);
        return show(trim({ name: text(c.CompanyName), legal_name: text(c.LegalName), country: text(c.Country), year_starts_in: text(c.FiscalYearStartMonth), practice_company: o.sandbox ? true : undefined }));
      },
    },
    report('ProfitAndLoss', 'quickbooks_profit_and_loss', 'The profit and loss report from QuickBooks: income, costs and profit between two dates.'),
    report('CashFlow', 'quickbooks_cash_flow', 'The cash flow report from QuickBooks: money in and out between two dates.'),
    {
      name: 'quickbooks_invoices',
      description: 'Invoices in QuickBooks. Ask for the overdue, open (not fully paid), paid or all ones, for everybody or one customer.',
      inputSchema: {
        type: 'object',
        properties: {
          status: { type: 'string', enum: ['overdue', 'open', 'paid', 'all'], description: 'Open if left out.' },
          days_overdue: { type: 'integer', description: 'With overdue: only those at least this many days late.' },
          customer: { type: 'string', description: 'Part of the customer’s name.' },
          since: { type: 'string', description: 'Only invoices dated on or after this day, as YYYY-MM-DD.' },
          limit: { type: 'integer', description: 'How many at most, up to 100. 25 if left out.' },
        },
        additionalProperties: false,
      },
      readOnly: true,
      async run(a) {
        const status = str(a.status) || 'open';
        const where: string[] = [];
        if (status === 'overdue') {
          const late = new Date(`${now()}T00:00:00Z`);
          late.setUTCDate(late.getUTCDate() - limitArg(a.days_overdue, 1, 3650));
          where.push("Balance > '0'", `DueDate <= '${late.toISOString().slice(0, 10)}'`);
        } else if (status === 'open') where.push("Balance > '0'");
        else if (status === 'paid') where.push("Balance = '0'");
        else if (status !== 'all') throw new ToolError('status must be overdue, open, paid or all.');
        if (str(a.since)) where.push(`TxnDate >= '${dayArg(a.since, '', 'since')}'`);
        const who = str(a.customer).slice(0, 100);
        if (who) {
          const found = list((await query(`select Id, DisplayName from Customer where DisplayName like ${quoted(`%${who}%`)} maxresults 30`)).Customer);
          if (found.length === 0) return `QuickBooks has no customer whose name has “${who}” in it.`;
          where.push(`CustomerRef in (${found.map((c) => quoted(text(c.Id))).join(', ')})`);
        }
        const from = `from Invoice${where.length ? ` where ${where.join(' and ')}` : ''}`;
        const limit = limitArg(a.limit);
        const [rows, counted] = [await query(`select * ${from} orderby DueDate maxresults ${limit}`), await query(`select count(*) ${from}`)];
        const invoices = list(rows.Invoice);
        const total = typeof counted.totalCount === 'number' ? counted.totalCount : invoices.length;
        if (invoices.length === 0) return `No ${status === 'all' ? '' : `${status} `}invoices match.`;
        return show({
          showing: invoices.length,
          of: total,
          invoices: invoices.map((i) =>
            trim({
              number: text(i.DocNumber),
              customer: text(obj(i.CustomerRef).name),
              date: text(i.TxnDate),
              due: text(i.DueDate),
              total: i.TotalAmt,
              still_owed: i.Balance,
              currency: text(obj(i.CurrencyRef).value),
            }),
          ),
        });
      },
    },
    {
      name: 'quickbooks_transactions',
      description: 'Every transaction in QuickBooks between two dates: date, type, name, account and amount. Keep the dates close together for a busy company.',
      inputSchema: {
        type: 'object',
        properties: { start_date: { type: 'string', description: 'First day, as YYYY-MM-DD. Thirty days ago if left out.' }, end_date: DATES.end_date },
        additionalProperties: false,
      },
      readOnly: true,
      async run(a) {
        const end = dayArg(a.end_date, now(), 'end_date');
        const back = new Date(`${end}T00:00:00Z`);
        back.setUTCDate(back.getUTCDate() - 30);
        return reportText(await get('reports/TransactionList', dates({ start_date: str(a.start_date) || back.toISOString().slice(0, 10), end_date: end })));
      },
    },
  ];
}
