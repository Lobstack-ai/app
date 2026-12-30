/**
 * Team templates: a channel and its agents in one click (agent channels,
 * step 9).
 *
 * WHY A TEAM IS BUILT FROM AGENT TEMPLATES, NOT ALONGSIDE THEM
 *
 * A team names its agents by `BOT_TEMPLATES` id and carries nothing about
 * them of its own: no second copy of a role or a brief that could drift from
 * the one the Agent templates screen shows (the drift `templates.ts` was made
 * to end). What a team adds is only what belongs to the channel: its name,
 * the one sentence it is for, who leads, and a few starter notes for the
 * brief. Like an agent template, nothing here is stored: a team made from a
 * template is an ordinary channel the person can rename, re-staff or empty.
 *
 * WHAT THE STARTER FACTS MAY SAY
 *
 * They go into the brief as the person's own notes, so every agent reads them
 * on every turn (`briefBlock`). That is why they are only things true for any
 * business -- ways of working ("Ask before sending anything to a customer.") --
 * and never a number, a tool or a policy we would be making up for them.
 */

import type { Id } from './domain.js';
import { botTemplate } from './templates.js';

/**
 * A job a team knows how to run, written down as steps.
 *
 * WHY STEPS AND NOT A PROMPT. "Close the month" to one agent is one long turn
 * nobody can see into. As steps, each part has one agent, the next one starts
 * with what the last one made, and two things a careful company asks for are
 * in the shape of it rather than in an agent's good manners: somebody ELSE
 * checks the work (`check`: it passes, or it goes back with what to fix), and
 * a person says yes before the part that matters (`ask`). dispatch.ts holds
 * both. Nothing here is a permission: a step that sends or pays still asks
 * when it gets there.
 */
export interface TeamPlayStep {
  /** Agent template id, one of the team's `agents`. */
  agent: string;
  /** What it does, starting with a verb. */
  part: string;
  /** Waits for the person's yes before it starts. */
  ask?: boolean;
  /** Checks the step before it. Never the agent that did that step. */
  check?: boolean;
}

export interface TeamPlayTemplate {
  id: string;
  /** "Month-End Close". */
  name: string;
  /** What you end up with. */
  line: string;
  /** What to type to start it: "Which month?" */
  about: string;
  steps: TeamPlayStep[];
}

/** A team's own copy of a job, with its real agents in it. Theirs to change. */
export interface TeamPlay {
  id: string;
  name: string;
  line: string;
  about: string;
  steps: Array<{ botId: Id; part: string; ask: boolean; check: boolean }>;
  /** Stops before a step that would start past this much, in dollars. Null: only the agents' own budgets. */
  capUsd: number | null;
}

export interface TeamTemplate {
  /** Stable key, sent by `team.create`. Never written to the database. */
  id: string;
  /** The card's title, and the channel's default name, lower-cased (#sales). */
  name: string;
  /** The card's one line: what the team does for you. */
  blurb: string;
  /** The channel's purpose: one plain sentence. */
  purpose: string;
  /** Agent template ids, lead first. 2-6 of them. */
  agents: string[];
  /** The agent template that coordinates; one of `agents`. */
  lead: string;
  /** Starter facts for the brief, by 'person'. 2-3, true for any business. */
  facts: string[];
  /**
   * The first question, already typed in the team home's "Ask the team" box
   * when the team is made from the welcome: one Enter from a first answer
   * (Brandon, 2026-11-02: cut the steps between installing and a team's
   * first good answer). Something any business can ask on day one, with no
   * app connected yet, in the person's own voice.
   */
  starter: string;
  /**
   * What to ask next (UX 8): two or three more questions, offered as chips
   * under the team home's Ask box until the team has its first conversation.
   * Same rules as `starter`: day-one questions, no app needed, the person's
   * own voice. Never the starter itself, which is already typed in the box.
   */
  next: string[];
  /**
   * Whether the team starts with the daily summary on (step 10). Read by
   * `team.create` once that step exists; until then it is only data.
   */
  digest: boolean;
  /** The jobs it knows, ready to run. */
  plays: TeamPlayTemplate[];
}

export const TEAM_TEMPLATES: TeamTemplate[] = [
  {
    id: 'sales',
    name: 'Sales',
    blurb: 'Finds the right people, writes the first email, and follows up after every call.',
    purpose: 'Find new customers, follow up with the ones we are talking to, and keep every deal moving.',
    agents: ['pipeline', 'prospecting', 'deck-builder'],
    lead: 'pipeline',
    facts: [
      'Ask before sending anything to a customer or a lead.',
      'Write the way we already write to customers, short and plain.',
      'Keep notes on every deal in one place, so anyone can pick it up.',
    ],
    starter: 'Get me ready for my next sales call',
    next: ['Write a follow-up email after a first meeting', 'Find ten companies like my best customer', 'Turn my notes into a short sales deck'],
    digest: true,
    plays: [
      {
        id: 'account-plan',
        name: 'Account Plan',
        line: 'A plan for one customer: who decides, what they need, and the first message',
        about: 'Which customer or company?',
        steps: [
          { agent: 'prospecting', part: 'Find out what this company does, who decides there and what changed lately, with a source for each' },
          { agent: 'pipeline', part: 'Say why they would buy from us, what could stop them, and the next three steps' },
          { agent: 'deck-builder', part: 'Check every fact has a source and every step has a date', check: true },
          { agent: 'pipeline', part: 'Write the first message in our own voice, ready to send', ask: true },
        ],
      },
      {
        id: 'quarter-review',
        name: 'Quarter Review',
        line: 'Every open deal, what is stuck, and what to do about each',
        about: 'Which quarter, and where are your deals written down?',
        steps: [
          { agent: 'pipeline', part: 'List every open deal with its size, its last contact and what it waits for' },
          { agent: 'prospecting', part: 'Check the list against the notes and say what is missing or out of date', check: true },
          { agent: 'pipeline', part: 'Pick the deals most likely to slip and say what to do about each' },
          { agent: 'deck-builder', part: 'Make a short deck of it for the team meeting', ask: true },
        ],
      },
    ],
  },
  {
    id: 'finance',
    name: 'Finance',
    blurb: 'Keeps the books matched, chases unpaid invoices, and says where the money went.',
    purpose: 'Keep the books right, get invoices paid, and tell us where the money goes.',
    agents: ['ledger', 'collections', 'spend'],
    lead: 'ledger',
    facts: [
      'Ask before paying, refunding or moving any money.',
      'Ask before sending a reminder to a customer.',
      'Say where every number came from.',
    ],
    starter: 'Make me a simple monthly budget I can fill in',
    next: ['Write a polite reminder for an unpaid invoice', 'Explain what to check before the month ends', 'Sort these costs into categories'],
    digest: true,
    plays: [
      {
        id: 'month-end',
        name: 'Month-End Close',
        line: 'The month matched, the odd ones explained, and a summary you can sign',
        about: 'Which month, and where are the statements?',
        steps: [
          { agent: 'ledger', part: 'Match every payment in and out against the bank, and list what does not match' },
          { agent: 'spend', part: 'Check the matching, and try to find a reason for each one left over', check: true },
          { agent: 'spend', part: 'Explain where the money went this month and what changed from last month' },
          { agent: 'collections', part: 'List who still owes us, how late each one is and how much' },
          { agent: 'ledger', part: 'Write the month on one page, with every number traced to its source', ask: true },
        ],
      },
      {
        id: 'late-payers',
        name: 'Late Payers',
        line: 'Who is late, a fair order to chase them in, and the reminders written',
        about: 'Where are your invoices?',
        steps: [
          { agent: 'collections', part: 'List unpaid invoices, oldest first, with what was promised' },
          { agent: 'ledger', part: 'Check none of them has already been paid', check: true },
          { agent: 'collections', part: 'Write a reminder for each, firmer the later it is', ask: true },
        ],
      },
    ],
  },
  {
    id: 'support',
    name: 'Support',
    blurb: 'Sorts the inbox, drafts the replies, and puts the urgent ones in front of you.',
    purpose: 'Answer customers quickly and kindly, and make sure nothing urgent waits.',
    agents: ['help-desk', 'reply-drafter', 'customer-voice'],
    lead: 'help-desk',
    facts: [
      'Ask before sending anything to a customer.',
      'Anything about money, a refund or an angry customer goes to a person first.',
      'Answer from what we have written down; when it is not there, say so.',
    ],
    starter: 'Write a kind reply to a customer whose order is late',
    next: ['Write answers to our five most common questions', 'Draft a reply that says no to a refund, kindly', 'Sum up what customers asked for this week'],
    digest: true,
    plays: [
      {
        id: 'hard-reply',
        name: 'A Hard Reply',
        line: 'A careful answer to a difficult customer, checked before you see it',
        about: 'Paste what the customer wrote',
        steps: [
          { agent: 'help-desk', part: 'Say what the customer needs, what went wrong and what we have promised before' },
          { agent: 'reply-drafter', part: 'Write a reply that owns the problem and says what happens next' },
          { agent: 'customer-voice', part: 'Read it as the customer would. Check it answers everything and promises nothing we can’t do', check: true },
          { agent: 'help-desk', part: 'Put the final reply together with anything a person must decide', ask: true },
        ],
      },
      {
        id: 'week-of-customers',
        name: 'What Customers Said',
        line: 'The week’s questions in a few themes, and the answers worth writing down',
        about: 'Where do customer messages come in?',
        steps: [
          { agent: 'customer-voice', part: 'Group the week’s messages into themes, with how many and one real example each' },
          { agent: 'help-desk', part: 'Check the counts and the examples against the messages', check: true },
          { agent: 'reply-drafter', part: 'Write a standard answer for the most common ones', ask: true },
        ],
      },
    ],
  },
  {
    id: 'marketing',
    name: 'Marketing',
    blurb: 'Writes the posts and emails, shares each launch everywhere, and designs what they need.',
    purpose: 'Tell people what we make, in posts, emails and launches, and keep it all sounding like us.',
    agents: ['content', 'launch-distributor', 'lifecycle-email', 'creative-director'],
    lead: 'content',
    facts: [
      'Ask before publishing or sending anything.',
      'Write the way we already sound, not like an advert.',
      'Never make a claim about the product we cannot back up.',
    ],
    starter: 'Write three short posts that say what we do',
    next: ['Draft an email announcing something new', 'Plan a month of posts, one a week', 'Rewrite our About page so it sounds like us'],
    digest: true,
    plays: [
      {
        id: 'launch',
        name: 'Launch',
        line: 'Everything one launch needs, in one voice, checked and ready',
        about: 'What are you launching, and when?',
        steps: [
          { agent: 'content', part: 'Write the one sentence that says what is new and who it is for, then the announcement' },
          { agent: 'launch-distributor', part: 'Check every claim in it is one we can back up, and cut the ones we can’t', check: true },
          { agent: 'lifecycle-email', part: 'Write the email to people who already know us' },
          { agent: 'creative-director', part: 'Design one picture that works everywhere it will go' },
          { agent: 'launch-distributor', part: 'Lay out a post for each channel with its picture and time, ready for your yes', ask: true },
        ],
      },
      {
        id: 'month-of-posts',
        name: 'A Month of Posts',
        line: 'Four weeks of posts that sound like you, with a reason for each',
        about: 'What should people know about you this month?',
        steps: [
          { agent: 'content', part: 'Plan a month of posts, one line each, with why each one is worth reading' },
          { agent: 'creative-director', part: 'Check the plan for repeats and for anything that sounds like an advert', check: true },
          { agent: 'content', part: 'Write them in full', ask: true },
        ],
      },
    ],
  },
  {
    id: 'engineering',
    name: 'Engineering',
    blurb: 'Turns a request into a change that is built, reviewed, tested for holes and written down.',
    purpose: 'Build what was asked for, have somebody else check it, and leave the code easier to work in than we found it.',
    agents: ['architect', 'spec-writer', 'bug-fixer', 'pr-review', 'security', 'changelog'],
    lead: 'architect',
    facts: [
      'Work on a branch and never on the main one.',
      'Nobody approves their own change.',
      'A fix is not done until a test shows it.',
    ],
    starter: 'Explain how this project fits together',
    next: ['Find the riskiest part of our code', 'Turn this idea into a plan we can build', 'Look at the last change and say what worries you'],
    digest: true,
    plays: [
      {
        id: 'ship-a-change',
        name: 'Ship a Change',
        line: 'A change that is planned, built, reviewed and checked for security holes',
        about: 'What should change, and in which project?',
        steps: [
          { agent: 'spec-writer', part: 'Write down what changes, what stays the same and how we will know it works' },
          { agent: 'architect', part: 'Check the plan fits how the system is built, and name anything it would break', check: true },
          { agent: 'bug-fixer', part: 'Build it on a branch, with a test that fails without it', ask: true },
          { agent: 'pr-review', part: 'Review the change line by line. Run the tests yourself', check: true },
          { agent: 'security', part: 'Look at the change as an attacker would, and say what you would try', check: true },
          { agent: 'changelog', part: 'Write what changed in words a user would understand', ask: true },
        ],
      },
      {
        id: 'hunt-a-bug',
        name: 'Hunt a Bug',
        line: 'The real cause, a fix with a test, and somebody else’s eyes on it',
        about: 'What goes wrong, and how do you see it?',
        steps: [
          { agent: 'bug-fixer', part: 'Make the bug happen, and find the real cause before changing anything' },
          { agent: 'architect', part: 'Check that is the cause and not only where it shows', check: true },
          { agent: 'bug-fixer', part: 'Fix it on a branch, with a test that failed before', ask: true },
          { agent: 'pr-review', part: 'Review the fix, and look for the same mistake elsewhere', check: true },
        ],
      },
    ],
  },
  {
    id: 'security-team',
    name: 'Security',
    blurb: 'Looks for the ways in, checks who can reach what, and keeps proof that somebody looked.',
    purpose: 'Find the weak spots before somebody else does, and keep a record of what was checked and what was fixed.',
    agents: ['security', 'dependency', 'watchdog', 'fact-checker'],
    lead: 'security',
    facts: [
      'Look, and never break in: no attacks on anything that is live.',
      'Say how bad it is, and how sure you are, for every finding.',
      'Never write a password or a key in a report.',
    ],
    starter: 'Give me a simple security checklist for a small company',
    next: ['What should we do first if a laptop is stolen', 'Check this project for passwords left in the code', 'List the questions to ask a new supplier about safety'],
    digest: true,
    plays: [
      {
        id: 'security-review',
        name: 'Security Review',
        line: 'What is weak, how bad it is, and what to fix first, with proof for each',
        about: 'Which project, and what does it do?',
        steps: [
          { agent: 'security', part: 'List who could attack this, what they want and every way in' },
          { agent: 'dependency', part: 'Find the parts we did not write that have known holes' },
          { agent: 'security', part: 'Look for holes in our own code, with the file and line for each' },
          { agent: 'fact-checker', part: 'Check each finding is real, and drop the ones you cannot show', check: true },
          { agent: 'security', part: 'Write the report, worst first, with the smallest fix for each', ask: true },
        ],
      },
      {
        id: 'new-supplier',
        name: 'Check a Supplier',
        line: 'A short yes or no on a company before you give it your data',
        about: 'Which company, and what would it hold for you?',
        steps: [
          { agent: 'watchdog', part: 'Read what they publish about safety, outages and leaks, with a link for each' },
          { agent: 'security', part: 'Say what they would hold for us and what happens if they lose it' },
          { agent: 'fact-checker', part: 'Check every claim against its link, and mark what they only say about themselves', check: true },
          { agent: 'security', part: 'Give a yes, a no, or a yes with conditions', ask: true },
        ],
      },
    ],
  },
  {
    id: 'operations',
    name: 'Operations',
    blurb: 'Runs the week, catches what breaks, and writes down what was learned.',
    purpose: 'Keep things running, tell people early when they are not, and never have the same problem twice.',
    agents: ['ops', 'oncall', 'watchdog', 'chaser', 'weekly-report'],
    lead: 'ops',
    facts: [
      'Tell people what we know, what we do not, and when we will say more.',
      'Fix it first, and look for the reason after.',
      'Every task has one owner and one date.',
    ],
    starter: 'Make a checklist for opening and closing each day',
    next: ['Write a plan for when our website goes down', 'List the jobs we do every week and who does them', 'Write a kind reminder for things that are late'],
    digest: true,
    plays: [
      {
        id: 'something-broke',
        name: 'Something Broke',
        line: 'What happened, who it touches, what to tell them, and how it won’t happen again',
        about: 'What broke, and when did you notice?',
        steps: [
          { agent: 'oncall', part: 'Say what is broken, since when, and what changed just before' },
          { agent: 'ops', part: 'List who it touches, and the quickest safe way to get going again' },
          { agent: 'watchdog', part: 'Check it is really the cause, and that the way back is safe', check: true },
          { agent: 'ops', part: 'Write what to tell people now, in plain words', ask: true },
          { agent: 'oncall', part: 'Write what happened, minute by minute, and the one change that stops it happening again' },
        ],
      },
      {
        id: 'week-in-review',
        name: 'Week in Review',
        line: 'What got done, what slipped and who has it next',
        about: 'Which week?',
        steps: [
          { agent: 'weekly-report', part: 'Gather what got done, what did not and the numbers that matter' },
          { agent: 'watchdog', part: 'Check the numbers against where they came from', check: true },
          { agent: 'chaser', part: 'List everything late with its owner, and write each reminder' },
          { agent: 'weekly-report', part: 'Put it on one page', ask: true },
        ],
      },
    ],
  },
  {
    id: 'people',
    name: 'People',
    blurb: 'Runs hiring from the first advert to the first week, fairly and the same way each time.',
    purpose: 'Hire well, welcome people properly, and treat everyone by the same rules.',
    agents: ['people-ops', 'counsel', 'meeting-notes', 'sparring-partner'],
    lead: 'people-ops',
    facts: [
      'Judge people on the job and never on who they are.',
      'Keep what people tell us private.',
      'A person decides who is hired, never an agent.',
    ],
    starter: 'Write a job advert for our next hire',
    next: ['Plan a new person’s first week', 'Write fair interview questions for a manager', 'Turn our holiday rules into one clear page'],
    digest: false,
    plays: [
      {
        id: 'hire',
        name: 'Hire Somebody',
        line: 'The advert, fair questions, and a scorecard everyone uses',
        about: 'Which job, and what must they be able to do?',
        steps: [
          { agent: 'people-ops', part: 'Write what the job really is, and what somebody must be able to do on day one' },
          { agent: 'sparring-partner', part: 'Check for wishes dressed up as needs, and for words that put good people off', check: true },
          { agent: 'people-ops', part: 'Write the advert, six interview questions and what a good answer sounds like' },
          { agent: 'counsel', part: 'Check nothing in it is unfair or not allowed to be asked', check: true },
          { agent: 'people-ops', part: 'Make the scorecard and the plan for the interviews', ask: true },
        ],
      },
      {
        id: 'first-week',
        name: 'First Week',
        line: 'A new person’s first five days, hour by hour, with who meets them',
        about: 'Who is starting, when, and in what job?',
        steps: [
          { agent: 'people-ops', part: 'Plan the first five days, with who they meet and what they finish each day' },
          { agent: 'meeting-notes', part: 'List what must be ready before they arrive, with an owner and a date' },
          { agent: 'sparring-partner', part: 'Read it as the new person would. Check nothing is missing or too much', check: true },
          { agent: 'people-ops', part: 'Write the welcome message and the plan they will see', ask: true },
        ],
      },
    ],
  },
  {
    id: 'legal',
    name: 'Legal',
    blurb: 'Reads the contract, marks what is unusual, and drafts what to ask for.',
    purpose: 'Understand what we are agreeing to before we agree, and ask for fair terms.',
    agents: ['counsel', 'fact-checker', 'sparring-partner'],
    lead: 'counsel',
    facts: [
      'We are not a law firm: a lawyer reads anything that matters.',
      'Quote the exact words, with the clause, for every point.',
      'Never agree to anything for us.',
    ],
    starter: 'Explain this contract to me in plain words',
    next: ['List the questions to ask before we sign', 'What is unusual in this agreement', 'Write a polite email asking to change a term'],
    digest: false,
    plays: [
      {
        id: 'contract-review',
        name: 'Contract Review',
        line: 'What it says, what is unusual, what to ask for, and the email to ask it',
        about: 'Attach the contract, and say what you want from it',
        steps: [
          { agent: 'counsel', part: 'Say in plain words what each side must do, pay and give up, with the clause for each' },
          { agent: 'fact-checker', part: 'Check every point against the exact words of the contract', check: true },
          { agent: 'sparring-partner', part: 'Say how each unusual term could hurt us, worst first' },
          { agent: 'counsel', part: 'Write the changes to ask for and a polite email to ask for them', ask: true },
        ],
      },
    ],
  },
  {
    id: 'product',
    name: 'Product',
    blurb: 'Listens to customers, decides what to build next, and writes it down so it can be built.',
    purpose: 'Find out what people need, choose what is worth building, and say clearly what done looks like.',
    agents: ['spec-writer', 'customer-voice', 'analyst', 'sparring-partner', 'architect'],
    lead: 'spec-writer',
    facts: [
      'Start from something a customer said or did.',
      'Say what we will not do, and why.',
      'Small enough to finish beats big enough to impress.',
    ],
    starter: 'Help me choose what to build next',
    next: ['Write down what done looks like for this idea', 'What are customers asking for the most', 'Poke holes in this plan before we build it'],
    digest: true,
    plays: [
      {
        id: 'idea-to-plan',
        name: 'Idea to Plan',
        line: 'One idea, tested against real customers and turned into something you can build',
        about: 'What is the idea, and who is it for?',
        steps: [
          { agent: 'customer-voice', part: 'Find what customers have really said about this, with their words' },
          { agent: 'analyst', part: 'Say how many people it touches and how we would know it worked' },
          { agent: 'sparring-partner', part: 'Check the case for it, and make the best case against it', check: true },
          { agent: 'spec-writer', part: 'Write the smallest version worth building and what is left out' },
          { agent: 'architect', part: 'Check it can be built the way we work, and name the hard part', check: true },
          { agent: 'spec-writer', part: 'Split it into pieces of work, in order', ask: true },
        ],
      },
    ],
  },
  {
    id: 'research',
    name: 'Research',
    blurb: 'Answers a hard question with sources, has the answer checked, and makes it presentable.',
    purpose: 'Answer questions properly: from real sources, checked by somebody else, and short enough to use.',
    agents: ['research', 'librarian', 'analyst', 'fact-checker', 'deck-builder'],
    lead: 'research',
    facts: [
      'Every claim has a source somebody can open.',
      'Say what we could not find out.',
      'Newer beats older, and first-hand beats second-hand.',
    ],
    starter: 'Tell me what I should know about my market',
    next: ['Compare three ways to solve this problem', 'Sum up these documents and quote the key lines', 'What do people get wrong about this subject'],
    digest: false,
    plays: [
      {
        id: 'deep-answer',
        name: 'A Deep Answer',
        line: 'A hard question answered with sources, checked, on two pages',
        about: 'What do you want to know, and what will you decide with it?',
        steps: [
          { agent: 'research', part: 'Break the question into parts and answer each from first-hand sources' },
          { agent: 'librarian', part: 'Find what our own documents already say about it, with quotes' },
          { agent: 'analyst', part: 'Put the numbers side by side and say what they do and do not show' },
          { agent: 'fact-checker', part: 'Check every claim against its source, and strike what does not hold', check: true },
          { agent: 'research', part: 'Write the answer on two pages, the answer first' },
          { agent: 'deck-builder', part: 'Make a short deck of it', ask: true },
        ],
      },
    ],
  },
  {
    id: 'leadership',
    name: 'Leadership',
    blurb: 'Puts the whole company on two pages, honestly, for the people who decide.',
    purpose: 'Show how the company is really doing, and get decisions made and followed up.',
    agents: ['weekly-report', 'analyst', 'revenue', 'sparring-partner', 'deck-builder', 'meeting-notes'],
    lead: 'weekly-report',
    facts: [
      'Bad news goes first.',
      'Every number says where it came from and what day.',
      'A decision is not made until it has an owner.',
    ],
    starter: 'Help me write an update for the whole company',
    next: ['What should I ask in our next planning meeting', 'Write one page on where we are and where we are going', 'Turn these notes into decisions and owners'],
    digest: true,
    plays: [
      {
        id: 'board-update',
        name: 'Board Update',
        line: 'The numbers, the story and the hard questions, ready before the meeting',
        about: 'Which period, and where are the numbers?',
        steps: [
          { agent: 'revenue', part: 'Report what came in, what we lost and what changed since last time' },
          { agent: 'analyst', part: 'Check every number, and say which ones we should not lean on', check: true },
          { agent: 'weekly-report', part: 'Write what went well, what did not and what we need, on two pages' },
          { agent: 'sparring-partner', part: 'Ask the ten hardest questions they will ask, and check we answer them', check: true },
          { agent: 'deck-builder', part: 'Make the deck', ask: true },
        ],
      },
      {
        id: 'big-decision',
        name: 'A Big Decision',
        line: 'The choices side by side, the case against each, and a page to decide from',
        about: 'What do you have to decide, and by when?',
        steps: [
          { agent: 'analyst', part: 'Lay out the choices, with what each costs, gains and rules out' },
          { agent: 'sparring-partner', part: 'Make the best case against each one, the favourite most of all' },
          { agent: 'analyst', part: 'Check the case against, and fix the comparison where it is right', check: true },
          { agent: 'meeting-notes', part: 'Write the one page to decide from, with space for the decision and its owner', ask: true },
        ],
      },
    ],
  },
  {
    id: 'robotics',
    name: 'Robotics',
    blurb: 'Keeps robots working: reads their logs, finds the fault, and plans the repair.',
    purpose: 'Keep the robots safe and working, and know what is about to wear out before it does.',
    agents: ['robot-keeper', 'analyst', 'sparring-partner', 'changelog'],
    lead: 'robot-keeper',
    facts: [
      'No agent here is a safety system: stops, fences and speed limits stay in charge.',
      'Never move a robot: write what a person should do.',
      'Say what the robot reported, and keep it apart from what we think.',
    ],
    starter: 'Make a weekly check list for a robot arm',
    next: ['What should I look at when a robot stops', 'Plan the spare parts to keep on the shelf', 'Turn this fault log into what happened, in order'],
    digest: true,
    plays: [
      {
        id: 'robot-down',
        name: 'Robot Down',
        line: 'What stopped it, how to be sure, and a repair plan a person can follow',
        about: 'Which robot, what did it do, and where are its logs?',
        steps: [
          { agent: 'robot-keeper', part: 'Put the fault log in order and say what happened first' },
          { agent: 'analyst', part: 'Look for when it began, and for the same signs on the other robots' },
          { agent: 'sparring-partner', part: 'Check the cause fits everything we saw, and name what else it could be', check: true },
          { agent: 'robot-keeper', part: 'Write the repair step by step, with what to switch off first', ask: true },
          { agent: 'changelog', part: 'Write the entry for the robot’s own history' },
        ],
      },
    ],
  },
];

/** Lookup by id. Undefined rather than a throw: the id comes from a client. */
export function teamTemplate(id: string): TeamTemplate | undefined {
  return TEAM_TEMPLATES.find((t) => t.id === id);
}

/** What the agents who did the work may not be told to skip: the most steps a job can have. */
export const PLAY_STEPS_MAX = 8;
/** And how many jobs one team keeps. */
export const PLAYS_MAX = 24;

/**
 * A template's jobs with a real team's agents in them. `botFor` answers an
 * agent template id; a step nobody on the team can take is given to the lead,
 * except a check of the lead's own work, which is left out: a check by the
 * agent that did the work is no check.
 */
export function playsFor(team: TeamTemplate, botFor: (agent: string) => Id | undefined): TeamPlay[] {
  const lead = botFor(team.lead) ?? team.agents.map(botFor).find((x): x is Id => Boolean(x));
  if (!lead) return [];
  return team.plays.map((play) => {
    const steps: TeamPlay['steps'] = [];
    for (const s of play.steps) {
      const botId = botFor(s.agent) ?? lead;
      if (s.check && checkedBy(steps) === botId) continue;
      steps.push({ botId, part: s.part, ask: s.ask === true, check: s.check === true });
    }
    return { id: play.id, name: play.name, line: play.line, about: play.about, steps, capUsd: null };
  });
}

/** Whose work a check placed after `before` would look at: the nearest step that made something. */
export function checkedBy(before: ReadonlyArray<{ botId: Id; check?: boolean | undefined }>): Id | null {
  for (let i = before.length - 1; i >= 0; i -= 1) if (!before[i]!.check) return before[i]!.botId;
  return null;
}

/**
 * What is wrong with a job's steps, in words for the person, or null.
 * One rule for the client's editor and the daemon's door.
 */
export function playProblem(steps: ReadonlyArray<{ botId: Id; part: string; check?: boolean | undefined }>): string | null {
  if (steps.length === 0) return 'Add at least one step.';
  if (steps.length > PLAY_STEPS_MAX) return `A job can have ${PLAY_STEPS_MAX} steps. Start it with those, and ask for the rest after.`;
  for (let i = 0; i < steps.length; i += 1) {
    if (!steps[i]!.check) continue;
    const whose = checkedBy(steps.slice(0, i));
    if (whose === null) return 'A check needs a step before it to look at.';
    if (whose === steps[i]!.botId) return 'An agent can’t check its own work. Give the check to another one.';
  }
  return null;
}

/** The agents' default names, lead first -- the chips on a team's card. */
export function teamAgentNames(team: TeamTemplate): string[] {
  const ids = [team.lead, ...team.agents.filter((id) => id !== team.lead)];
  return ids.map((id) => botTemplate(id)?.name).filter((n): n is string => Boolean(n));
}

/**
 * A channel name nobody has: the team's own (`sales`), else `sales-2`,
 * `sales-3`... Compared case-blind, as the client's `checkChannelName` does.
 * Lower case with hyphens and at most 48 characters, the client's channel
 * rule (ui lib/channel.ts `normalizeChannelName`), kept short enough for a
 * suffix.
 */
export function freeChannelName(wanted: string, taken: readonly string[]): string {
  const base =
    wanted
      .trim()
      .replace(/^#/, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 44)
      .replace(/-+$/, '') || 'team';
  const used = new Set(taken.map((n) => n.trim().replace(/^#+/, '').toLowerCase()));
  if (!used.has(base)) return base;
  for (let i = 2; ; i += 1) {
    const next = `${base}-${i}`;
    if (!used.has(next)) return next;
  }
}
