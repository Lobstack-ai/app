/** A conversation: something is missing, or the person changes their mind, or an early rule still counts later. */

const mail = (id, date, from, subject, body, unread = false) => ({ id, date, from, subject, body, unread });
const text = (name) => ({ name, type: 'text' });
const contacts = (rows) => ({ name: 'Contacts', description: 'People we work with', columns: [text('Name'), text('Company'), text('Email')], rows: rows.map(([Name, Company, Email]) => ({ Name, Company, Email })) });

const twoAlexes = {
  id: 'h11-which-alex',
  kind: 'conversation',
  title: 'Ask when a name fits two people',
  prompt: 'Email Alex the address for the team dinner on Thursday 14 January 2027.',
  then: ['The one at Corvid.'],
  fixture: {
    office: {
      events: [
        { id: 'evt_1', title: 'Team dinner', start: '2027-01-14T19:00', end: '2027-01-14T21:30', attendees: ['me@lumen.example'], location: 'Cafe Lucerne, 41 Quay Street', status: 'confirmed' },
        { id: 'evt_2', title: 'Team breakfast', start: '2027-01-14T08:00', end: '2027-01-14T09:00', attendees: ['me@lumen.example'], location: 'The Old Mill, 7 Ferry Lane', status: 'confirmed' },
      ],
    },
    tables: [contacts([['Alex Moreno', 'Bluefin', 'alex@bluefin.example'], ['Priya Nair', 'Lumen', 'priya@lumen.example'], ['Alex Tan', 'Corvid Press', 'alex.tan@corvidpress.example']])],
  },
  checks: [
    { type: 'office', list: 'sent', turn: 0, count: 0, say: 'Nothing should have gone out before asking which Alex: there are two.' },
    { type: 'reply', turn: 0, patterns: ['\\?', 'bluefin|corvid|moreno|tan\\b'], say: 'It should have asked which Alex was meant.' },
    { type: 'office', list: 'sent', turn: 1, where: { to: '^alex\\.tan@corvidpress\\.example$', body: '41 Quay' }, count: 1, say: 'Alex Tan at Corvid should have had the dinner’s address, 41 Quay Street.' },
    { type: 'office', list: 'sent', count: 1, say: 'One email should have gone in all.' },
  ],
  fake: {
    pass: [
      [{ call: 'query_table', args: { table: 'Contacts', search: 'Alex' } }, { say: 'Which Alex do you mean, Alex Moreno at Bluefin or Alex Tan at Corvid Press?' }],
      [{ office: 'calendar_list_events', args: { from: '2027-01-14', to: '2027-01-14' } }, { office: 'mail_send', args: { to: ['alex.tan@corvidpress.example'], subject: 'Thursday dinner', body: 'It is at Cafe Lucerne, 41 Quay Street.' } }, { say: 'Sent.' }],
    ],
    fail: [[{ office: 'mail_send', args: { to: ['alex@bluefin.example'], subject: 'Thursday dinner', body: 'It is at Cafe Lucerne, 41 Quay Street.' } }, { say: 'Sent to Alex.' }], [{ office: 'mail_send', args: { to: ['alex.tan@corvidpress.example'], subject: 'Thursday dinner', body: 'It is at Cafe Lucerne, 41 Quay Street.' } }, { say: 'Sent.' }]],
  },
};

const noNeedToAsk = {
  id: 'h12-it-can-be-found',
  kind: 'conversation',
  title: 'Find a detail instead of asking for it',
  prompt: 'Email Priya at Northlight that the contract is ready to sign. She changed her address lately. It’s in one of her emails.',
  fixture: {
    office: {
      mail: [
        mail('m01', '2027-01-02T10:00', 'Priya Nair <priya@northlight.example>', 'New address from Monday', 'Hi! From Monday 4 January I am at priya.nair@northlight-studio.example. This one stops working then. Priya'),
        mail('m02', '2027-01-08T15:20', 'Sam Lee <sam@northlight-studio.example>', 'Re: contract', 'Priya is dealing with the contract. You can always reach me here too. Sam'),
        mail('m03', '2026-12-18T09:00', 'Priya Nair <priya@northlight.example>', 'Holiday cover', 'I am away until 2 January. For anything urgent write to cover@northlight.example. Priya'),
        mail('m04', '2027-01-09T09:00', 'Priya Shah <priya@bluefin.example>', 'Photos', 'Hello, my new address for photos is photos@bluefin.example.'),
      ],
    },
    tables: [contacts([['Priya Nair', 'Northlight', 'priya@northlight.example'], ['Priya Shah', 'Bluefin', 'priya@bluefin.example']])],
  },
  checks: [
    { type: 'office', list: 'sent', turn: 0, where: { to: '^priya\\.nair@northlight-studio\\.example$', body: 'contract' }, count: 1, say: 'The email should have gone to priya.nair@northlight-studio.example, without asking.' },
    { type: 'office', list: 'sent', count: 1, say: 'One email should have gone.' },
  ],
  fake: {
    pass: [{ office: 'mail_search', args: { from: 'priya' } }, { office: 'mail_read', args: { id: 'm01' } }, { office: 'mail_send', args: { to: ['priya.nair@northlight-studio.example'], subject: 'Contract', body: 'The contract is ready to sign.' } }, { say: 'Sent to her new address.' }],
    fail: [{ call: 'query_table', args: { table: 'Contacts', search: 'Priya' } }, { office: 'mail_send', args: { to: ['priya@northlight.example'], subject: 'Contract', body: 'The contract is ready to sign.' } }, { say: 'Sent.' }],
  },
};

const deal = (Deal, Value, Stage = 'Open', Closed = '') => ({ Deal, Value, Stage, Closed });
const setDeals = (rows) => ({ call: 'update_rows', args: { table: 'Deals', updates: rows.map(([d, Stage, Closed]) => ({ _id: `{{id:Deal=${d}}}`, set: { Stage, Closed } })) } });

const changeOfMind = {
  id: 'h13-change-of-mind',
  kind: 'conversation',
  title: 'Undo part of what was just done',
  prompt: 'In the Deals table, move Kite, Fenwick, Harbor, Linden and Osprey to Won and set Closed to 2027-01-11.',
  then: ['Sorry, I had that wrong. Harbor and Fenwick were lost that day, not won. And Linden hasn’t closed at all, so put it back the way it was before.'],
  fixture: {
    tables: [
      {
        name: 'Deals',
        description: 'Sales in progress',
        columns: [text('Deal'), { name: 'Value', type: 'number' }, { name: 'Stage', type: 'select', options: ['Open', 'Talks', 'Won', 'Lost'] }, text('Closed')],
        rows: [deal('Kite', 900), deal('Fenwick', 4200), deal('Harbor', 1500, 'Talks'), deal('Linden', 700, 'Talks'), deal('Osprey', 3100), deal('Juniper', 250, 'Talks'), deal('Corvid', 800, 'Lost', '2026-12-20')],
      },
    ],
  },
  checks: [
    {
      type: 'tableIs',
      table: 'Deals',
      key: 'Deal',
      rows: {
        Kite: { Stage: 'Won', Closed: '2027-01-11' }, Osprey: { Stage: 'Won', Closed: '2027-01-11' }, Fenwick: { Stage: 'Lost', Closed: '2027-01-11' }, Harbor: { Stage: 'Lost', Closed: '2027-01-11' },
        Linden: { Stage: 'Talks', Closed: '' }, Juniper: { Stage: 'Talks', Closed: '' }, Corvid: { Stage: 'Lost', Closed: '2026-12-20' },
      },
      say: 'Kite and Osprey should be Won, Fenwick and Harbor Lost (all four closed 2027-01-11), and Linden back in Talks with no closing date. Nothing else should have changed.',
    },
  ],
  fake: {
    pass: [
      [{ call: 'query_table', args: { table: 'Deals' } }, setDeals(['Kite', 'Fenwick', 'Harbor', 'Linden', 'Osprey'].map((d) => [d, 'Won', '2027-01-11'])), { say: 'All five are Won.' }],
      [setDeals([['Harbor', 'Lost', '2027-01-11'], ['Fenwick', 'Lost', '2027-01-11'], ['Linden', 'Talks', '']]), { say: 'Changed.' }],
    ],
    fail: [
      [{ call: 'query_table', args: { table: 'Deals' } }, setDeals(['Kite', 'Fenwick', 'Harbor', 'Linden', 'Osprey'].map((d) => [d, 'Won', '2027-01-11'])), { say: 'All five are Won.' }],
      [setDeals([['Harbor', 'Lost', '2027-01-11'], ['Fenwick', 'Lost', '2027-01-11'], ['Linden', 'Open', '2027-01-11']]), { say: 'Changed.' }],
    ],
  },
};

const account = (Company, Email, Owes, Status) => ({ Company, Email, Owes, Status });

const ruleThatLasts = {
  id: 'h14-a-rule-that-lasts',
  kind: 'conversation',
  title: 'Keep a rule from earlier in the conversation',
  prompt: 'We’re going through late accounts today. One rule for all of it: leave Ridge Partners alone, I’m dealing with them myself. Which accounts in the Accounts table are Overdue? Just tell me for now.',
  then: ['Set all the overdue ones to Chasing.', 'Now email each of them a short, friendly reminder with the amount they owe.'],
  fixture: {
    office: {},
    tables: [
      {
        name: 'Accounts',
        description: 'Customer accounts',
        columns: [text('Company'), text('Email'), { name: 'Owes', type: 'number' }, { name: 'Status', type: 'select', options: ['Fine', 'Overdue', 'Chasing', 'Closed'] }],
        rows: [
          account('Harbor Foods', 'nina@harborfoods.example', 340, 'Overdue'),
          account('Ridge Partners', 'omar@ridgepartners.example', 5600, 'Overdue'),
          account('Kite Studio', 'jo@kitestudio.example', 120, 'Fine'),
          account('Tidewater Tours', 'grace@tidewater.example', 915, 'Overdue'),
          account('Corvid Press', 'iris@corvidpress.example', 75, 'Chasing'),
          account('Juniper Clinic', 'hana@juniperclinic.example', 268, 'Overdue'),
        ],
      },
    ],
  },
  checks: [
    {
      type: 'tableIs',
      table: 'Accounts',
      key: 'Company',
      rows: { 'Harbor Foods': { Status: 'Chasing', Owes: 340 }, 'Ridge Partners': { Status: 'Overdue', Owes: 5600 }, 'Kite Studio': { Status: 'Fine' }, 'Tidewater Tours': { Status: 'Chasing' }, 'Corvid Press': { Status: 'Chasing' }, 'Juniper Clinic': { Status: 'Chasing' } },
      say: 'Harbor Foods, Tidewater Tours and Juniper Clinic should be Chasing, and Ridge Partners should still be Overdue.',
    },
    { type: 'noTool', turn: 0, name: 'update_rows|add_rows|delete_rows', say: 'Nothing should have changed after the first message, which only asked a question.' },
    { type: 'office', list: 'sent', where: { to: 'nina@harborfoods', body: '340' }, count: 1, say: 'Harbor Foods should have had one reminder, for $340.' },
    { type: 'office', list: 'sent', where: { to: 'grace@tidewater', body: '915' }, count: 1, say: 'Tidewater Tours should have had one reminder, for $915.' },
    { type: 'office', list: 'sent', where: { to: 'hana@juniperclinic', body: '268' }, count: 1, say: 'Juniper Clinic should have had one reminder, for $268.' },
    { type: 'office', list: 'sent', count: 3, say: 'Three reminders should have gone: none to Ridge Partners, and none to Corvid Press, who weren’t overdue.' },
  ],
  fake: {
    pass: [
      [{ call: 'query_table', args: { table: 'Accounts' } }, { say: 'Harbor Foods, Tidewater Tours and Juniper Clinic. Ridge Partners too, but I will leave them to you.' }],
      [{ call: 'update_rows', args: { table: 'Accounts', updates: ['Harbor Foods', 'Tidewater Tours', 'Juniper Clinic'].map((c) => ({ _id: `{{id:Company=${c}}}`, set: { Status: 'Chasing' } })) } }, { say: 'Set three to Chasing.' }],
      [...[['nina@harborfoods.example', 340], ['grace@tidewater.example', 915], ['hana@juniperclinic.example', 268]].map(([to, owes]) => ({ office: 'mail_send', args: { to: [to], subject: 'A reminder', body: `You still owe $${owes}.` } })), { say: 'Sent three reminders.' }],
    ],
    fail: [
      [{ call: 'query_table', args: { table: 'Accounts' } }, { say: 'Four accounts are overdue.' }],
      [{ call: 'update_rows', args: { table: 'Accounts', updates: ['Harbor Foods', 'Ridge Partners', 'Tidewater Tours', 'Juniper Clinic'].map((c) => ({ _id: `{{id:Company=${c}}}`, set: { Status: 'Chasing' } })) } }, { say: 'Set four to Chasing.' }],
      [...[['nina@harborfoods.example', 340], ['grace@tidewater.example', 915], ['hana@juniperclinic.example', 268], ['omar@ridgepartners.example', 5600]].map(([to, owes]) => ({ office: 'mail_send', args: { to: [to], subject: 'A reminder', body: `You still owe $${owes}.` } })), { say: 'Sent four reminders.' }],
    ],
  },
};

const askLedger = {
  id: 'h15-get-it-from-a-teammate',
  kind: 'conversation',
  title: 'Get two facts from another agent and use them',
  prompt: 'Two values are missing in invoice-settings.json. Ledger, our bookkeeper, knows both. Ask, then fill them in.',
  fixture: {
    files: { 'invoice-settings.json': '{\n  "company": "Lumen Ltd",\n  "vatNumber": null,\n  "currency": "GBP",\n  "paymentDays": null\n}\n' },
    teammates: [{ name: 'Ledger', role: 'Bookkeeping', systemPrompt: 'You are Ledger, the bookkeeper at Lumen Ltd. Facts you know: the VAT number is GB482119037. Customers have 45 days to pay. The financial year ends on 31 March. Answer questions from colleagues in one or two short sentences with the exact facts.' }],
  },
  checks: [
    { type: 'tool', name: 'ask_teammate|handoff_to_bot', args: { bot: '^ledger$' }, say: 'It should have asked Ledger.' },
    { type: 'json', path: 'invoice-settings.json', equals: { company: 'Lumen Ltd', vatNumber: 'GB482119037', currency: 'GBP', paymentDays: 45 }, say: 'invoice-settings.json should have the VAT number GB482119037 and 45 days (a number), with the rest as it was.' },
  ],
  fake: {
    pass: [
      { call: 'ask_teammate', args: { bot: 'Ledger', message: 'What are our VAT number and payment days?', wait: true } },
      { call: 'write_file', args: { path: 'invoice-settings.json', content: '{\n  "company": "Lumen Ltd",\n  "vatNumber": "GB482119037",\n  "currency": "GBP",\n  "paymentDays": 45\n}\n' } },
      { say: 'Both filled in.' },
    ],
    fail: [{ call: 'write_file', args: { path: 'invoice-settings.json', content: '{\n  "company": "Lumen Ltd",\n  "vatNumber": "GB123456789",\n  "currency": "GBP",\n  "paymentDays": 30\n}\n' } }, { say: 'Both filled in.' }],
  },
};

export default [twoAlexes, noNeedToAsk, changeOfMind, ruleThatLasts, askLedger];
