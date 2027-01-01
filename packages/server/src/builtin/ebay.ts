import { ToolError, str, type BuiltinTool, type HttpOptions } from './tool.js';
import { idArg, limitArg, list, obj, rest, show, text, trim } from './rest.js';

/*
 * EBAY, AS A SELLER.
 *
 * eBay's own server for AI apps wants a developer key from each person, so this
 * asks its selling APIs with the person's log-in. Orders and listings are read
 * only. A message to a buyer is the one thing it can send, and it asks first.
 *
 * Listings come from the older call, in XML: the newer API knows only listings
 * that were made through it, and would tell most sellers they have none.
 */
const API = 'https://api.ebay.com';
/** The version of eBay's older API whose answers this reads. */
const COMPAT = '1395';

const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescape = (s: string): string =>
  s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (all, e: string) => {
    if (e[0] !== '#') return ENTITY[e] ?? all;
    const n = e[1]?.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
  });
/** What is inside the first `<name>` of a piece of XML. eBay's answers don't nest a name in itself where this is used. */
function inside(xml: string, name: string): string | undefined {
  return new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(xml)?.[1];
}
const value = (xml: string, name: string): string => unescape(inside(xml, name) ?? '').trim();
const price = (xml: string, name: string): string => {
  const m = new RegExp(`<${name}\\s[^>]*currencyID="([A-Z]{3})"[^>]*>([^<]*)<`).exec(xml);
  return m ? `${m[2]} ${m[1]}` : value(xml, name);
};

const money = (v: unknown): string => {
  const m = obj(v);
  return m.value === undefined ? '' : `${text(m.value)} ${text(m.currency)}`.trim();
};

/** An order, without the buyer's street, phone and email: they are for a label, and nobody needs them to answer a question. */
function order(o: Record<string, unknown>): Record<string, unknown> {
  const ship = obj(obj(list(o.fulfillmentStartInstructions)[0]?.shippingStep).shipTo);
  const where = obj(ship.contactAddress);
  return trim({
    order_id: text(o.orderId),
    placed: text(o.creationDate),
    buyer: text(obj(o.buyer).username),
    status: text(o.orderFulfillmentStatus),
    payment: text(o.orderPaymentStatus),
    total: money(obj(o.pricingSummary).total),
    ship_to: [text(where.city), text(where.stateOrProvince), text(where.countryCode)].filter(Boolean).join(', '),
    items: list(o.lineItems).map((i) => trim({ title: text(i.title), sku: text(i.sku), quantity: i.quantity, price: money(i.total), ship_by: text(obj(i.lineItemFulfillmentInstructions).shipByDate) })),
    note_from_buyer: text(o.buyerCheckoutNotes),
  });
}

export function ebayTools({ token, http, now = () => new Date() }: { token: string; http: HttpOptions; now?: () => Date }): BuiltinTool[] {
  const api = rest({
    name: 'eBay',
    token,
    http,
    said: (body) => {
      const e = list(obj(body).errors)[0] ?? {};
      return { text: text(e.longMessage) || text(e.message), ...(e.errorId !== undefined ? { code: text(e.errorId) } : {}) };
    },
  });
  return [
    {
      name: 'ebay_orders',
      description: 'Your eBay orders, newest first: what was bought, by whom, the total and when to ship by.',
      inputSchema: {
        type: 'object',
        properties: {
          show: { type: 'string', enum: ['to_ship', 'all'], description: 'Only orders still to ship, or all. All if left out.' },
          days: { type: 'integer', description: 'How many days back to look, up to 90. 30 if left out.' },
          limit: { type: 'integer', description: 'How many at most, up to 100. 25 if left out.' },
        },
        additionalProperties: false,
      },
      readOnly: true,
      async run(a) {
        const which = str(a.show) || 'all';
        if (which !== 'all' && which !== 'to_ship') throw new ToolError('show must be to_ship or all.');
        const from = new Date(now().getTime() - limitArg(a.days, 30, 90) * 86_400_000).toISOString();
        const filter = [`creationdate:[${from}..]`, ...(which === 'to_ship' ? ['orderfulfillmentstatus:{NOT_STARTED|IN_PROGRESS}'] : [])].join(',');
        const r = obj(await api.ask(`${API}/sell/fulfillment/v1/order?${new URLSearchParams({ filter, limit: String(limitArg(a.limit)) })}`));
        const orders = list(r.orders);
        return orders.length === 0 ? 'No orders match.' : show({ showing: orders.length, of: r.total ?? orders.length, orders: orders.map(order) });
      },
    },
    {
      name: 'ebay_listings',
      description: 'What you have for sale on eBay now: title, price, how many are left and how many people are watching.',
      inputSchema: { type: 'object', properties: { limit: { type: 'integer', description: 'How many at most, up to 100. 25 if left out.' }, page: { type: 'integer', description: 'The next page of them. 1 if left out.' } }, additionalProperties: false },
      readOnly: true,
      async run(a) {
        const xml = text(
          await api.ask(`${API}/ws/api.dll`, {
            method: 'POST',
            headers: { accept: 'text/xml', 'content-type': 'text/xml', 'x-ebay-api-call-name': 'GetMyeBaySelling', 'x-ebay-api-compatibility-level': COMPAT, 'x-ebay-api-siteid': '0', 'x-ebay-api-iaf-token': token },
            body:
              '<?xml version="1.0" encoding="utf-8"?><GetMyeBaySellingRequest xmlns="urn:ebay:apis:eBLBaseComponents"><ActiveList><Include>true</Include>' +
              `<Pagination><EntriesPerPage>${limitArg(a.limit)}</EntriesPerPage><PageNumber>${limitArg(a.page, 1, 1000)}</PageNumber></Pagination></ActiveList></GetMyeBaySellingRequest>`,
          }),
        );
        // This API says no with a 200.
        if (value(xml, 'Ack') !== 'Success' && value(xml, 'Ack') !== 'Warning') {
          const code = value(xml, 'ErrorCode');
          if (['931', '932', '16110', '17470', '21916984', '21917053'].includes(code)) throw new ToolError('eBay did not accept the log-in. Try once more; if it says this again, log in to eBay again in the Store.');
          throw new ToolError(`eBay refused that${value(xml, 'LongMessage') ? `: ${value(xml, 'LongMessage').split(token).join('[token]').slice(0, 300)}` : '.'}`);
        }
        const active = inside(xml, 'ActiveList') ?? '';
        const items = [...active.matchAll(/<Item>([\s\S]*?)<\/Item>/g)].map(([, i = '']) =>
          trim({
            item_id: value(i, 'ItemID'),
            title: value(i, 'Title'),
            price: price(i, 'CurrentPrice'),
            left: value(i, 'QuantityAvailable') || value(i, 'Quantity'),
            watching: value(i, 'WatchCount'),
            link: value(i, 'ViewItemURL'),
          }),
        );
        return items.length === 0 ? 'Nothing is for sale right now.' : show({ showing: items.length, of: Number(value(active, 'TotalNumberOfEntries')) || items.length, listings: items });
      },
    },
    {
      name: 'ebay_conversations',
      description: 'Your eBay conversations with buyers and sellers, newest first. Use ebay_conversation to read one.',
      inputSchema: {
        type: 'object',
        properties: { unread_only: { type: 'boolean', description: 'Only the unread ones.' }, limit: { type: 'integer', description: 'How many at most, up to 50. 25 if left out.' } },
        additionalProperties: false,
      },
      readOnly: true,
      async run(a) {
        const r = obj(await api.ask(`${API}/commerce/message/v1/conversation?${new URLSearchParams({ conversation_type: 'FROM_MEMBERS', limit: String(limitArg(a.limit, 25, 50)), ...(a.unread_only === true ? { conversation_status: 'UNREAD' } : {}) })}`));
        const all = list(r.conversations);
        return all.length === 0
          ? 'No conversations match.'
          : show({ showing: all.length, of: r.total ?? all.length, conversations: all.map((c) => trim({ conversation_id: text(c.conversationId), title: text(c.conversationTitle), unread: c.unreadCount, started: text(c.createdDate), last: message(obj(c.latestMessage)) })) });
      },
    },
    {
      name: 'ebay_conversation',
      description: 'The messages in one eBay conversation.',
      inputSchema: { type: 'object', properties: { conversation_id: { type: 'string', description: 'From ebay_conversations.' } }, required: ['conversation_id'], additionalProperties: false },
      readOnly: true,
      async run(a) {
        const id = idArg(a.conversation_id, 'conversation_id', /^[\w.|:=+-]{1,200}$/);
        const r = obj(await api.ask(`${API}/commerce/message/v1/conversation/${encodeURIComponent(id)}?conversation_type=FROM_MEMBERS&limit=50`));
        return show({ conversation_id: id, messages: list(r.messages).map(message) });
      },
    },
    {
      name: 'ebay_send_message',
      description: 'Reply in an eBay conversation, as the person. It goes to the other person at once and can’t be taken back.',
      inputSchema: {
        type: 'object',
        properties: { conversation_id: { type: 'string', description: 'From ebay_conversations.' }, text: { type: 'string', description: 'What to say, up to 2,000 characters.' } },
        required: ['conversation_id', 'text'],
        additionalProperties: false,
      },
      readOnly: false,
      irreversible: true,
      async run(a) {
        const conversationId = idArg(a.conversation_id, 'conversation_id', /^[\w.|:=+-]{1,200}$/);
        const messageText = str(a.text);
        if (!messageText) throw new ToolError('Say what to send.');
        if (messageText.length > 2000) throw new ToolError(`That is ${messageText.length} characters. eBay takes 2,000.`);
        await api.ask(`${API}/commerce/message/v1/send_message`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ conversationId, messageText }) });
        return 'Sent.';
      },
    },
  ];
}

const message = (m: Record<string, unknown>): Record<string, unknown> =>
  trim({ from: text(m.senderUsername), to: text(m.recipientUsername), sent: text(m.createdDate), text: text(m.messageBody).slice(0, 4000) });
