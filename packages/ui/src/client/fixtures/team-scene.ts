/**
 * A team answering one question, live, for the website's footage
 * (`?fixtures=1&team=<template id>`).
 *
 * The param starts that team from its template the way "Start a team" does
 * (`team.create`), and the first question asked in it plays the whole team
 * run back over the event stream: the pick ("Pipeline is taking this"), the
 * lead splitting the work (split_work), each part running in the same thread
 * marked `partOf` the lead's message, one combined answer with the parts
 * folded under it, and then the one step that changes something outside the
 * app waiting for a yes.
 *
 * Fixtures only: nothing here runs against a daemon. The words are written
 * for each template, so a team only ever does its own job on camera.
 */

export interface TeamScenePart {
  /** The teammate's template name, as `team.create` names the agent. */
  agent: string;
  task: string;
  /** What it looks at while it works, in tool terms (read-only). */
  calls: { server: string; tool: string; args: unknown; result: unknown }[];
  answer: string;
}

export interface TeamScene {
  templateId: string;
  /** The question the footage types. Not matched: any first question plays the scene. */
  ask: string;
  parts: TeamScenePart[];
  answer: string;
  approval: { server: string; target: string; intention: string; detail: string };
}

const args = (o: unknown): string => JSON.stringify(o, null, 2);

export const TEAM_SCENES: Record<string, TeamScene> = {
  sales: {
    templateId: 'sales',
    ask: 'Get me ready for Thursday’s call with Acme Freight.',
    parts: [
      {
        agent: 'Prospecting',
        task: 'Find what has changed at Acme Freight since the demo',
        calls: [
          { server: 'notion', tool: 'search', args: { query: 'Acme Freight' }, result: { results: 3 } },
          { server: 'zapier', tool: 'gmail_find_email', args: { query: 'from:acmefreight.example' }, result: { found: 4 } },
        ],
        answer: 'Acme Freight opened a second depot in Leeds on 20 Oct and is hiring six dispatchers. Dana Reyes is still the buyer; their CFO, Priya Nair, joined the last email thread.',
      },
      {
        agent: 'Decks',
        task: 'Update the pricing slides for 40 seats, billed annually',
        calls: [
          { server: 'notion', tool: 'fetch', args: { page: 'Pricing 2026' }, result: { plan: 'Team', annual: 32 } },
        ],
        answer: 'The deck now quotes 40 seats on the Team plan at $32 a seat a month, billed annually: $15,360 a year. Slide 6 answers their security questions.',
      },
    ],
    answer: [
      'You’re ready for Thursday. Three things to know:',
      '',
      '1. **They’re growing.** A second depot opened in Leeds last week, so ask whether the 40 seats include it.',
      '2. **Priya Nair, their CFO, is now on the thread.** Lead with the annual price: **$15,360** for 40 seats.',
      '3. **The deck is updated**, with pricing on slide 4 and security on slide 6.',
      '',
      'I’ve drafted a note to Dana confirming the agenda. It goes when you approve it.',
    ].join('\n'),
    approval: {
      server: 'zapier',
      target: 'zapier/gmail_send_email',
      intention: 'Email Dana Reyes the agenda for Thursday’s call',
      detail: args({
        to: 'dana@acmefreight.example',
        cc: 'priya@acmefreight.example',
        subject: 'Thursday at 2pm: agenda',
        body: [
          'Hi Dana,',
          '',
          'Looking forward to Thursday. I’d suggest we cover three things:',
          '',
          '1. Seats for the new Leeds depot',
          '2. Annual pricing for 40 seats ($15,360 a year)',
          '3. Your security questions',
          '',
          'Priya, glad to have you on the call too.',
          '',
          'Best,',
          'Sam',
        ].join('\n'),
      }),
    },
  },
  finance: {
    templateId: 'finance',
    ask: 'Are we ready to close October?',
    parts: [
      {
        agent: 'Collections',
        task: 'List what customers still owe for October',
        calls: [
          { server: 'stripe', tool: 'list_invoices', args: { status: 'open', month: '2026-10' }, result: { open: 3, total: 6840 } },
        ],
        answer: 'Three invoices are open, $6,840 in all. Acme Dental (INV-2291, $3,200) is 24 days late; the other two are due this week.',
      },
      {
        agent: 'Spend',
        task: 'Check October’s card spend for anything unexpected',
        calls: [
          { server: 'stripe', tool: 'list_charges', args: { month: '2026-10' }, result: { charges: 214 } },
        ],
        answer: 'Card spend is $18,420, in line with September. One new subscription: a $49 design tool nobody has signed in to since it started.',
      },
    ],
    answer: [
      'Nearly. October can close once two things are settled:',
      '',
      '1. **$6,840 is still owed.** Acme Dental is the only invoice more than three weeks late.',
      '2. **One new $49 subscription** hasn’t been used. Worth cancelling before November renews.',
      '',
      'I’ve drafted a friendly reminder to Acme Dental. It goes when you approve it.',
    ].join('\n'),
    approval: {
      server: 'zapier',
      target: 'zapier/gmail_send_email',
      intention: 'Send Acme Dental a friendly reminder about INV-2291',
      detail: args({
        to: 'accounts@acmedental.example',
        subject: 'INV-2291: a friendly reminder',
        body: 'Hi there,\n\nA quick reminder that INV-2291 for $3,200 was due on 8 October. You can pay it here: https://pay.northwind.example/INV-2291\n\nThanks,\nNorthwind',
      }),
    },
  },
  support: {
    templateId: 'support',
    ask: 'What came in overnight, and what needs me?',
    parts: [
      {
        agent: 'Replies',
        task: 'Draft replies to the simple questions from overnight',
        calls: [
          { server: 'zapier', tool: 'gmail_find_email', args: { query: 'to:support@ newer_than:1d' }, result: { found: 14 } },
        ],
        answer: 'Eleven of the 14 were simple: password resets, an invoice copy and two how-to questions. Each has a draft reply waiting.',
      },
      {
        agent: 'Customer Voice',
        task: 'Find what customers asked for more than once',
        calls: [
          { server: 'zapier', tool: 'gmail_find_email', args: { query: 'to:support@ newer_than:7d' }, result: { found: 63 } },
        ],
        answer: 'Three customers this week asked for a CSV export of their invoices. Nothing else came up twice.',
      },
    ],
    answer: [
      '14 emails came in overnight. One needs you:',
      '',
      '1. **Lena at Ferris Bakery is locked out** before her Monday payroll run. A reply with a reset link is ready.',
      '2. **Eleven simple replies are drafted**, waiting for a look.',
      '3. **Three customers asked for a CSV export** of invoices this week.',
      '',
      'Lena’s reply goes when you approve it.',
    ].join('\n'),
    approval: {
      server: 'zapier',
      target: 'zapier/gmail_send_email',
      intention: 'Reply to Lena at Ferris Bakery with a sign-in link',
      detail: args({
        to: 'lena@ferrisbakery.example',
        subject: 'Re: Locked out before payroll',
        body: 'Hi Lena,\n\nSorry about that. This link signs you straight in and lets you set a new password. It works for the next hour:\nhttps://app.northwind.example/reset/8f2c\n\nIf it gives you any trouble, reply here and I’ll call you.\n\nBest,\nSupport',
      }),
    },
  },
  marketing: {
    templateId: 'marketing',
    ask: 'Turn this week’s release into a launch.',
    parts: [
      {
        agent: 'Email Sequences',
        task: 'Draft the launch email for customers',
        calls: [
          { server: 'notion', tool: 'fetch', args: { page: 'Release notes 0.9' }, result: { items: 6 } },
        ],
        answer: 'The launch email is drafted: “Invoices that chase themselves”, 140 words, one button to try it.',
      },
      {
        agent: 'Launch Distributor',
        task: 'Plan where the launch post goes and when',
        calls: [
          { server: 'notion', tool: 'search', args: { query: 'Content calendar November' }, result: { results: 1 } },
        ],
        answer: 'LinkedIn and the blog on Tuesday at 9:00, the newsletter on Wednesday. Tuesday is free on the content calendar.',
      },
      {
        agent: 'Creative Director',
        task: 'Pick the image for the post',
        calls: [
          { server: 'notion', tool: 'search', args: { query: 'Brand images invoices' }, result: { results: 4 } },
        ],
        answer: 'The before-and-after of an invoice list from the brand folder fits best. It’s already sized for LinkedIn.',
      },
    ],
    answer: [
      'The launch is ready to schedule:',
      '',
      '1. **The post**: “Invoices that chase themselves”, written from the release notes.',
      '2. **Where and when**: LinkedIn and the blog on Tuesday at 9:00, then the newsletter on Wednesday.',
      '3. **The email and the image** are drafted and picked.',
      '',
      'Adding it to the content calendar waits for your yes.',
    ].join('\n'),
    approval: {
      server: 'notion',
      target: 'notion/create_page',
      intention: 'Add the launch post to the content calendar for Tuesday 9:00',
      detail: args({
        database: 'Content calendar',
        title: 'Invoices that chase themselves',
        date: 'Tuesday 9:00',
        channels: ['LinkedIn', 'Blog'],
        status: 'Scheduled',
      }),
    },
  },
};

/** The team this page load starts with, if any (`?team=sales`). */
export function teamSceneParam(search = globalThis.location?.search ?? ''): TeamScene | null {
  const id = new URLSearchParams(search).get('team');
  return id ? TEAM_SCENES[id] ?? null : null;
}
