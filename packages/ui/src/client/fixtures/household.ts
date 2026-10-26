/**
 * A second demo workspace, for the website's everyday footage (2026-10-26):
 * `?fixtures=1&ws=home` opens "Personal" in place of Northwind. Alex Morgan's
 * own agents, one per everyday job -- email, scheduling, documents, research
 * and bills -- each with one thread that stops where Lobstack is most itself:
 * the agent has done the reading, and the one step that changes something
 * outside the app waits for a yes.
 *
 * Built with the same Scene machinery as the departments (departments.ts), so
 * the threads, runs, steps and approvals have exactly the shape the daemon
 * gives them. Every connector named is one Lobstack can reach today: Gmail
 * and Google Calendar go through Zapier, research through Tavily. The summary
 * is what the daemon's own output tool asks for (server/src/outputTools.ts):
 * post_document with formats ["pdf"], in that tool's words.
 *
 * The people, the companies and every address are made up.
 */
import type { Bot, Run, Workspace } from '@harness/core';
import { args, seedScenes, type Into, type Scene } from './departments.js';

const MIN = 60_000;

/** True when the URL asks for the personal workspace (`?fixtures=1&ws=home`). */
export function householdRequested(search = globalThis.location?.search ?? ''): boolean {
  return new URLSearchParams(search).get('ws') === 'home';
}

export const HOUSEHOLD_WORKSPACE: Pick<Workspace, 'name' | 'knowledgeMd' | 'billTo' | 'labsPayments'> = {
  name: 'Personal',
  knowledgeMd: [
    '# About me',
    '',
    'Anything every agent should know before it acts.',
    '',
    '- I am Alex Morgan. Sign emails "Alex".',
    '- Evenings work best for anything social. Not Mondays.',
    '- Nothing is paid, cancelled, booked or sent without me saying yes.',
  ].join('\n'),
  billTo: null,
  labsPayments: false,
};

const SUMMARY_TITLE = 'Planning meeting, October 20: summary';
const SUMMARY_MARKDOWN = [
  `# ${SUMMARY_TITLE}`,
  '',
  '**Decided**',
  '',
  '- The spring newsletter moves to April 2, so the new pricing is in it.',
  '- We keep two suppliers for packaging until the new one has delivered twice.',
  '- The shared drive is tidied before anyone adds the Q1 files.',
  '',
  '**Who does what**',
  '',
  '| Who | What | By |',
  '| --- | --- | --- |',
  '| Jordan | Final pricing table | Oct 27 |',
  '| Sam | Ask both suppliers for December dates | Oct 24 |',
  '| Priya | Shared drive clean-up | Oct 31 |',
  '| Alex | Newsletter draft | Nov 7 |',
  '',
  '**Next meeting:** November 3, 10:00.',
].join('\n');

const SCENES: Scene[] = [
  {
    key: 'email',
    agent: {
      name: 'Inbox',
      role: 'Email: reads it all, drafts what needs an answer',
      systemPrompt: 'You look after Alex’s email. Short, friendly replies signed "Alex". Say what needs Alex and what does not.',
      budgetUsd: 5,
    },
    title: 'This week’s email',
    ask: 'Go through this week’s email and draft replies to anything that needs me. Do Jordan’s first.',
    reply: [
      '**31** new emails this week. **Three** need you; the rest are receipts, newsletters and notifications.',
      '',
      '- **Jordan** asked to move Thursday’s call. You are free at 3, so the reply offers 3:00.',
      '- **Dr. Hale’s office** wants you to confirm Tuesday at 9:15. Drafted.',
      '- **Your landlord** needs a time for the boiler check. Drafted with your free mornings.',
      '',
      'Jordan’s is first. The other two wait behind it.',
    ].join('\n'),
    calls: [
      {
        server: 'zapier',
        tool: 'gmail_find_email',
        args: { query: 'newer_than:7d -from:me' },
        result: { found: 31, needsReply: 3 },
        latencyMs: 1_310,
        readOnly: true,
      },
      {
        server: 'zapier',
        tool: 'google_calendar_find_events',
        args: { start: 'Thursday', end: 'Thursday' },
        result: { events: [{ title: 'Call with Jordan', start: '11:00' }], freeFrom: '13:00' },
        latencyMs: 880,
        readOnly: true,
      },
    ],
    approval: {
      kind: 'mcp',
      server: 'zapier',
      target: 'zapier/gmail_send_email',
      intention: 'Reply to Jordan: move Thursday’s call to 3:00',
      detail: args({
        to: 'jordan.ellis@harbor.example',
        subject: 'Re: Can we move Thursday?',
        body: ['Hi Jordan,', '', 'No problem. Does 3:00 on Thursday work? Same link as before.', '', 'Alex'].join('\n'),
      }),
    },
    costUsd: 0.0124,
    agoMs: 12 * MIN,
  },
  {
    key: 'scheduling',
    agent: {
      name: 'Calendar',
      role: 'Scheduling: finds the time and sends the invites',
      systemPrompt: 'You find times that work for everyone and send the invites. Evenings for social plans, never Mondays.',
      budgetUsd: 5,
    },
    title: 'Dinner with Sam and Priya',
    ask: 'Find an evening next week for dinner with Sam and Priya and send the invite. Not Monday.',
    reply: [
      'In the group email Sam said **Wednesday or Thursday** and Priya said **anything but Thursday**.',
      '',
      'Your calendar is free on **Wednesday from 6:00**, so the invite is for Wednesday at 7:00 at Luca’s, the place Priya suggested, for two hours.',
    ].join('\n'),
    calls: [
      {
        server: 'zapier',
        tool: 'gmail_find_email',
        args: { query: 'from:(sam OR priya) dinner newer_than:14d' },
        result: { found: 4, latest: 'Wednesday or Thursday works for me' },
        latencyMs: 1_150,
        readOnly: true,
      },
      {
        server: 'zapier',
        tool: 'google_calendar_find_events',
        args: { start: 'next Tuesday', end: 'next Friday' },
        result: { free: ['Tue after 8:00 pm', 'Wed after 6:00 pm', 'Fri after 7:30 pm'] },
        latencyMs: 910,
        readOnly: true,
      },
    ],
    approval: {
      kind: 'mcp',
      server: 'zapier',
      target: 'zapier/google_calendar_create_detailed_event',
      intention: 'Invite Sam and Priya to dinner on Wednesday at 7:00',
      detail: args({
        summary: 'Dinner with Sam and Priya',
        start: 'Wednesday, October 28, 7:00 pm',
        end: 'Wednesday, October 28, 9:00 pm',
        location: 'Luca’s, 214 Elm Street',
        attendees: 'sam.ortiz@mail.example, priya.nair@mail.example',
      }),
    },
    costUsd: 0.0098,
    agoMs: 10 * MIN,
  },
  {
    key: 'documents',
    agent: {
      name: 'Writer',
      role: 'Documents: summaries, letters and reports from your notes',
      systemPrompt: 'You turn rough notes into clear documents: what was decided, who does what, and by when. One page when it fits.',
      budgetUsd: 5,
    },
    title: 'Tuesday’s meeting, summed up',
    ask: 'Turn my notes from Tuesday’s planning meeting into a one-page summary I can send to the team: what we decided, who does what, and the dates.',
    reply: [
      'From your notes: **three decisions**, **four** people with something to do, and the next meeting on **November 3**.',
      '',
      'It fits on one page, as a PDF to send: the decisions first, then a table of who does what by when.',
    ].join('\n'),
    calls: [
      {
        server: 'builtin',
        tool: 'read_file',
        args: { path: 'Notes/2026-10-20 planning meeting.md' },
        result: { lines: 64 },
        latencyMs: 40,
        readOnly: true,
      },
    ],
    approval: {
      kind: 'artifact',
      server: null,
      // post_document's own targetFor, intentionFor and detailFor (outputTools.ts).
      target: `post_document ${SUMMARY_TITLE}`,
      intention: `Post “${SUMMARY_TITLE}” as a document`,
      detail: SUMMARY_MARKDOWN,
    },
    costUsd: 0.0142,
    agoMs: 8 * MIN,
  },
  {
    key: 'research',
    agent: {
      name: 'Research',
      role: 'Research: compares the options and recommends one',
      systemPrompt: 'You compare options side by side, check the claims, and recommend one with the reason in a sentence.',
      budgetUsd: 5,
    },
    title: 'Three quotes for the new fence',
    ask: 'Compare the three quotes for the new fence and tell me which one to go with. If it’s clear, tell them yes and ask when they can start.',
    reply: [
      '| | Price | Wood | Warranty | Can start |',
      '| --- | --- | --- | --- | --- |',
      '| **Oakline Fencing** | $4,860 | Cedar | 10 years | Nov 9 |',
      '| Brightside Yards | $4,200 | Pressure-treated pine | 2 years | Nov 2 |',
      '| Hartley & Co | $5,350 | Cedar | 10 years | Dec 1 |',
      '',
      '**Go with Oakline.** It is $660 more than Brightside, but cedar lasts about twice as long as treated pine and the warranty is five times longer. Hartley is the same fence for $490 more, and a month later.',
      '',
      'The yes to Oakline is ready, asking them to confirm November 9.',
    ].join('\n'),
    calls: [
      {
        server: 'zapier',
        tool: 'gmail_find_email',
        args: { query: 'fence quote has:attachment newer_than:30d' },
        result: { found: 3, attachments: ['Oakline quote.pdf', 'Brightside estimate.pdf', 'Hartley quote.pdf'] },
        latencyMs: 1_280,
        readOnly: true,
      },
      {
        server: 'tavily',
        tool: 'tavily_search',
        args: { query: 'cedar vs pressure treated pine fence lifespan' },
        result: { results: 6, answer: 'Cedar typically lasts 15 to 20 years, treated pine 7 to 10.' },
        latencyMs: 1_640,
        readOnly: true,
      },
    ],
    approval: {
      kind: 'mcp',
      server: 'zapier',
      target: 'zapier/gmail_send_email',
      intention: 'Accept Oakline Fencing’s quote and ask to start November 9',
      detail: args({
        to: 'quotes@oaklinefencing.example',
        subject: 'Re: Your quote for the back fence',
        body: [
          'Hi,',
          '',
          'Thanks for the quote. I would like to go ahead with the cedar fence at $4,860.',
          '',
          'Can you confirm November 9 as the start date?',
          '',
          'Alex',
        ].join('\n'),
      }),
    },
    costUsd: 0.0187,
    agoMs: 6 * MIN,
  },
  {
    key: 'money',
    agent: {
      name: 'Bills',
      role: 'Money: renewals, subscriptions and bills',
      systemPrompt: 'You keep track of what Alex pays for, from the receipts in Alex’s email. Say plainly what changed.',
      budgetUsd: 5,
    },
    title: 'What renews next month',
    ask: 'Go through my email and tell me what renews next month and what went up. If the gym went up, email them to cancel at the end of the month.',
    reply: [
      'Five things renew next month:',
      '',
      '- **Maple Street Fitness**, Nov 1: **$49** a month, up from **$39**',
      '- **TV streaming**, Nov 3: $15.49, the same as before',
      '- **Music**, Nov 8: $10.99, the same',
      '- **Photo storage**, Nov 12: $2.99, the same',
      '- **Car insurance**, Nov 20: $96.40, the same',
      '',
      'Only the gym went up, $10 a month. As you asked, the cancellation email is ready: it ends the membership on October 31, before it renews.',
    ].join('\n'),
    calls: [
      {
        server: 'zapier',
        tool: 'gmail_find_email',
        args: { query: '(receipt OR renewal OR invoice) newer_than:60d' },
        result: { found: 23 },
        latencyMs: 1_380,
        readOnly: true,
      },
      {
        server: 'zapier',
        tool: 'gmail_find_email',
        args: { query: 'from:members@maplestreetfitness.example' },
        result: { found: 2, latest: 'Your membership price is changing on November 1' },
        latencyMs: 1_020,
        readOnly: true,
      },
    ],
    approval: {
      kind: 'mcp',
      server: 'zapier',
      target: 'zapier/gmail_send_email',
      intention: 'Email Maple Street Fitness to cancel at the end of October',
      detail: args({
        to: 'members@maplestreetfitness.example',
        subject: 'Cancelling my membership at the end of October',
        body: [
          'Hello,',
          '',
          'I would like to cancel my membership (member number 20418) at the end of this month, on October 31, so that it does not renew on November 1.',
          '',
          'Could you confirm the cancellation by email, please?',
          '',
          'Thank you,',
          'Alex Morgan',
        ].join('\n'),
      }),
    },
    costUsd: 0.0154,
    agoMs: 4 * MIN,
  },
];

/** The agents' names, in the order the scenes are seeded. Tests read this. */
export const HOUSEHOLD_AGENTS = SCENES.map((s) => (typeof s.agent === 'string' ? s.agent : s.agent.name));

/** Seed the personal workspace's agents, threads and approvals into empty lists. */
export function seedHousehold(into: Into, templates: { template: Bot; runTemplate: Run }): void {
  seedScenes(into, SCENES, { tag: 'home', ...templates });
}
