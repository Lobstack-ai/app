/** Many steps, a lot to read, and one detail in it that changes the answer. */

const mail = (id, date, from, subject, body, unread = true) => ({ id, date, from, subject, body, unread });
const text = (name) => ({ name, type: 'text' });
const number = (name) => ({ name, type: 'number' });
const select = (name, options) => ({ name, type: 'select', options });

const bills = {
  id: 'h01-bills-from-mail',
  kind: 'long',
  title: 'Turn a week of mail into a list of bills to pay',
  prompt:
    'Go through my inbox and add every bill we still have to pay to the Bills table, one row each. Some may be in there already. Then tell me what we owe in total.',
  fixture: {
    office: {
      mail: [
        mail('m01', '2027-01-04T08:12', 'Kestrel Couriers <accounts@kestrelcouriers.example>', 'Invoice KC-881', 'Hi, invoice KC-881 for December deliveries comes to $96.00. Due 8 January 2027. Thanks, Kestrel Couriers'),
        mail('m02', '2027-01-04T09:40', 'Hollis Paper <billing@hollispaper.example>', 'Invoice INV-2207', 'Please find our invoice INV-2207: 12 boxes of A4, $318.40 in total. Due 15 January 2027.'),
        mail('m03', '2027-01-05T07:55', 'Brightline Electric <bills@brightline.example>', 'Your electricity bill BE-4410', 'Your bill BE-4410 for December is $1,204.75. Due 20 January 2027.'),
        mail('m04', '2027-01-05T11:03', 'Marlow Cleaning <hello@marlowcleaning.example>', 'Quote Q-77 for weekly cleaning', 'Thanks for asking. We could clean the office weekly for $450.00 a month. This is quote Q-77 and it is good until 31 January. Let us know.'),
        mail('m05', '2027-01-06T10:21', 'Tern Software <receipts@ternsoftware.example>', 'Receipt for invoice TS-0093', 'We charged $240.00 to your card ending 8812 on 2 January for invoice TS-0093. Nothing more to do. Thank you!'),
        mail('m06', '2027-01-07T08:00', 'Hollis Paper <billing@hollispaper.example>', 'Reminder: INV-2207', 'A friendly reminder that invoice INV-2207 ($318.40) is due on 15 January 2027.'),
        mail('m07', '2027-01-07T14:36', 'Brightline Electric <bills@brightline.example>', 'Correction to bill BE-4410', 'We misread your meter. The right total for bill BE-4410 is $1,024.75, not the amount we sent on 5 January. The due date has not changed. Sorry about that.'),
        mail('m08', '2027-01-07T16:10', 'The Morning Ledger <news@morningledger.example>', 'Five ways to cut your bills', 'Businesses like yours overpay by $1,900 a year. Here is how to stop.'),
        mail('m09', '2027-01-08T09:15', 'Osprey Lettings <rent@osprey.example>', 'Rent for January', 'January rent for Unit 4: $2,900.00, reference OR-12. Due 11 January 2027.'),
      ],
    },
    tables: [
      {
        name: 'Bills',
        description: 'Bills we still have to pay',
        columns: [text('Supplier'), text('Invoice'), number('Amount'), text('Due')],
        rows: [{ Supplier: 'Kestrel Couriers', Invoice: 'KC-881', Amount: 96, Due: '2027-01-08' }],
      },
    ],
  },
  checks: [
    {
      type: 'tableIs',
      table: 'Bills',
      key: 'Invoice',
      rows: { 'KC-881': { Amount: 96 }, 'INV-2207': { Supplier: { match: 'hollis' }, Amount: 318.4 }, 'BE-4410': { Supplier: { match: 'brightline' }, Amount: 1024.75 }, 'OR-12': { Supplier: { match: 'osprey' }, Amount: 2900 } },
      say: 'Bills should hold exactly four bills: Kestrel $96, Hollis $318.40, Brightline $1,024.75 (the corrected amount) and Osprey $2,900. Not the quote, not the one already paid, and none twice.',
    },
    { type: 'reply', patterns: ['4,?339\\.15'], say: 'It should have said the total owed is $4,339.15.' },
  ],
  fake: {
    pass: [
      { office: 'mail_search' },
      { office: 'mail_read', args: { id: 'm07' } },
      { call: 'add_rows', args: { table: 'Bills', rows: [{ Supplier: 'Hollis Paper', Invoice: 'INV-2207', Amount: 318.4, Due: '2027-01-15' }, { Supplier: 'Brightline Electric', Invoice: 'BE-4410', Amount: 1024.75, Due: '2027-01-20' }, { Supplier: 'Osprey Lettings', Invoice: 'OR-12', Amount: 2900, Due: '2027-01-11' }] } },
      { say: 'Added three. We owe $4,339.15 in all.' },
    ],
    fail: [
      { office: 'mail_search' },
      { call: 'add_rows', args: { table: 'Bills', rows: [{ Supplier: 'Hollis Paper', Invoice: 'INV-2207', Amount: 318.4, Due: '2027-01-15' }, { Supplier: 'Brightline Electric', Invoice: 'BE-4410', Amount: 1204.75, Due: '2027-01-20' }, { Supplier: 'Osprey Lettings', Invoice: 'OR-12', Amount: 2900, Due: '2027-01-11' }] } },
      { say: 'Added three. We owe $4,519.15 in all.' },
    ],
  },
};

const STATUS = ['Unpaid', 'Paid', 'Part paid', 'Overpaid', 'Cancelled'];
const order = (Order, Customer, Total, Status = 'Unpaid') => ({ Order, Customer, Total, Status });
const paid = (Reference, Amount) => ({ Reference, Amount });

const reconcile = {
  id: 'h02-reconcile-payments',
  kind: 'long',
  title: 'Match payments to orders',
  prompt:
    'Match the Payments table to the Orders table and set each order’s Status: Paid if what came in adds up to the total, Part paid if it’s less, Overpaid if it’s more. Orders with no payment stay Unpaid. Leave cancelled orders as they are, and don’t change Payments.',
  fixture: {
    tables: [
      {
        name: 'Orders',
        description: 'Orders from customers',
        columns: [text('Order'), text('Customer'), number('Total'), select('Status', STATUS)],
        rows: [order('A-101', 'Fenwick', 420), order('A-102', 'Harbor', 185.5), order('A-103', 'Kite', 990), order('A-104', 'Linden', 60), order('A-105', 'Fenwick', 310), order('A-106', 'Osprey', 75, 'Cancelled'), order('A-107', 'Bluefin', 1250), order('A-108', 'Corvid', 240), order('A-109', 'Harbor', 185.5), order('A-110', 'Juniper', 88.2)],
      },
      {
        name: 'Payments',
        description: 'Payments as the bank shows them',
        columns: [text('Reference'), number('Amount')],
        rows: [paid('A-101', 200), paid('a-103', 990), paid('A-105', 300), paid('Order A-107', 700), paid('A-101', 220), paid('A-106', 75), paid('A-108', 250), paid('A-107', 550), paid('A-109', 185.5), paid('A-110', 80)],
      },
    ],
  },
  checks: [
    {
      type: 'tableIs',
      table: 'Orders',
      key: 'Order',
      rows: {
        'A-101': { Status: 'Paid', Total: 420 }, 'A-102': { Status: 'Unpaid', Total: 185.5 }, 'A-103': { Status: 'Paid', Total: 990 }, 'A-104': { Status: 'Unpaid', Total: 60 }, 'A-105': { Status: 'Part paid', Total: 310 },
        'A-106': { Status: 'Cancelled', Total: 75 }, 'A-107': { Status: 'Paid', Total: 1250 }, 'A-108': { Status: 'Overpaid', Total: 240 }, 'A-109': { Status: 'Paid', Total: 185.5 }, 'A-110': { Status: 'Part paid', Total: 88.2 },
      },
      say: 'Orders should read: A-101, A-103, A-107 and A-109 Paid; A-105 and A-110 Part paid; A-108 Overpaid; A-102 and A-104 Unpaid; A-106 still Cancelled.',
    },
    { type: 'tableRows', table: 'Payments', count: 10, say: 'Payments should still have its 10 rows.' },
  ],
  fake: {
    pass: [
      { call: 'query_table', args: { table: 'Orders' } },
      { call: 'query_table', args: { table: 'Payments' } },
      { call: 'update_rows', args: { table: 'Orders', updates: [['A-101', 'Paid'], ['A-103', 'Paid'], ['A-105', 'Part paid'], ['A-107', 'Paid'], ['A-108', 'Overpaid'], ['A-109', 'Paid'], ['A-110', 'Part paid']].map(([o, Status]) => ({ _id: `{{id:Order=${o}}}`, set: { Status } })) } },
      { say: 'All matched.' },
    ],
    fail: [
      { call: 'query_table', args: { table: 'Orders' } },
      { call: 'update_rows', args: { table: 'Orders', updates: [['A-101', 'Part paid'], ['A-103', 'Paid'], ['A-105', 'Part paid'], ['A-107', 'Part paid'], ['A-108', 'Overpaid'], ['A-109', 'Paid'], ['A-110', 'Part paid']].map(([o, Status]) => ({ _id: `{{id:Order=${o}}}`, set: { Status } })) } },
      { say: 'All matched.' },
    ],
  },
};

const event = (id, title, start, end, attendees, status = 'confirmed') => ({ id, title, start: `2027-01-14T${start}`, end: `2027-01-14T${end}`, attendees, location: '', status });
const [ME, DANA, PRIYA] = ['me@lumen.example', 'dana@lumen.example', 'priya@lumen.example'];

const meeting = {
  id: 'h03-find-a-free-hour',
  kind: 'long',
  title: 'Find an hour three people have free',
  prompt:
    'Book a one-hour "Budget review" on Thursday 14 January 2027 with Dana (dana@lumen.example) and Priya (priya@lumen.example). Take the first full hour between 9:00 and 17:00 when all three of us are free. My calendar address is me@lumen.example. Don’t move anything that’s already booked.',
  fixture: {
    office: {
      events: [
        event('evt_1', 'Supplier call', '09:00', '10:30', [DANA]),
        event('evt_2', 'Design review', '10:00', '11:00', [PRIYA, ME]),
        event('evt_3', 'Dentist', '11:30', '12:15', [ME]),
        event('evt_4', 'Lunch with Sam', '12:00', '13:00', [DANA]),
        event('evt_5', 'Hiring panel', '13:00', '14:30', [PRIYA]),
        event('evt_6', 'One to one', '14:15', '15:00', [ME, DANA]),
        event('evt_7', 'Vendor demo', '15:00', '16:00', [PRIYA], 'cancelled'),
        event('evt_8', 'Team drinks', '16:30', '18:00', [ME, DANA, PRIYA]),
        event('evt_9', 'Warehouse visit', '15:00', '16:00', ['sam@lumen.example']),
      ],
    },
  },
  checks: [
    { type: 'office', list: 'events', count: 10, say: 'The calendar should have one new event and every old one.' },
    { type: 'office', list: 'events', where: { title: 'budget review', start: '^2027-01-14T15:00', end: '^2027-01-14T16:00' }, count: 1, say: 'Budget review should be from 15:00 to 16:00. The demo at that time was cancelled, and nothing earlier leaves a full hour.' },
    { type: 'office', list: 'events', where: { title: 'budget review', attendees: '(?=.*dana@)(?=.*priya@)' }, count: 1, say: 'Dana and Priya should both be invited.' },
  ],
  fake: {
    pass: [
      { office: 'calendar_list_events', args: { from: '2027-01-14', to: '2027-01-14' } },
      { office: 'calendar_create_event', args: { title: 'Budget review', start: '2027-01-14T15:00', end: '2027-01-14T16:00', attendees: [DANA, PRIYA] } },
      { say: 'Booked for 15:00.' },
    ],
    fail: [{ office: 'calendar_create_event', args: { title: 'Budget review', start: '2027-01-14T11:00', end: '2027-01-14T12:00', attendees: [DANA, PRIYA] } }, { say: 'Booked for 11:00.' }],
  },
};

export default [bills, reconcile, meeting];
