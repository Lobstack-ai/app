import { BOT_TEMPLATES, type Bot, type Connector, type Repo, type Skill } from '@harness/core';

/*
 * Short things to ask, by the job an agent was made for (the conversation
 * design, 2026-12-15: a chip is a few words, not a paragraph). Each needs
 * nothing connected: the agent can do it on day one. Engineering is left to
 * what the agent is bound to (a repository, GitHub), which says more.
 */
const BY_DEPARTMENT: Record<string, string[]> = {
  finance: ['Make a monthly budget', 'Chase unpaid invoices', 'Summarise this week’s spend'],
  sales: ['Prep me for my next call', 'Write a follow-up email', 'Find ten companies like my best'],
  support: ['Reply to a late-order customer', 'Answer our five common questions', 'Sum up this week’s requests'],
  marketing: ['Write three short posts', 'Draft a launch email', 'Plan a month of posts'],
  content: ['Write three short posts', 'Draft a newsletter', 'Plan a month of posts'],
  operations: ['Write this week’s update', 'Turn my notes into a summary', 'Make a checklist for a task'],
  legal: ['Explain a clause simply', 'Review a contract I paste', 'Draft a short NDA'],
  people: ['Draft a job post', 'Plan a new hire’s first week', 'Answer a policy question'],
};

/** The short starters for the job this agent was made for, or none. */
export function jobStarters(bot: Pick<Bot, 'name'>): string[] {
  const name = bot.name.trim().toLowerCase();
  const template = BOT_TEMPLATES.find((t) => t.name.toLowerCase() === name);
  return template ? (BY_DEPARTMENT[template.department] ?? []) : [];
}

/**
 * Things to ask a bot first, from what it can actually do.
 *
 * Derived from the bindings rather than from the template the bot was made
 * from: a bot does not remember its template, and a suggestion that needs a
 * repository the bot was never given is the "it doesn't work" report in
 * miniature. Every line here is something this bot, as configured right now,
 * can carry out.
 */
export function starterPrompts(input: {
  bot: Bot;
  repo: Repo | undefined;
  connectors: Connector[];
  skills: Skill[];
}): string[] {
  const { bot, repo, connectors, skills } = input;
  const out: string[] = [];
  const kinds = new Set(connectors.filter((c) => bot.connectorIds.includes(c.id)).map((c) => c.kind));

  /* The agent's own job first, when it was made from a template (matched by its name). */
  out.push(...jobStarters(bot));

  if (repo && repo.state === 'ready') {
    out.push(`Walk me through ${repo.name}`);
    out.push(`Run the tests in ${repo.name}`);
  }
  if (kinds.has('github') || kinds.has('gitlab')) out.push('Summarise pull requests waiting on me');
  if (kinds.has('sentry')) out.push('Find this week’s worst new error');
  if (kinds.has('slack')) out.push('Sum up this week in Slack');
  if (kinds.has('linear')) out.push('Which Linear issues are blocked?');
  if (kinds.has('notion')) out.push('List the open decisions in Notion');
  if (kinds.has('postgres') || kinds.has('supabase') || kinds.has('mongodb')) out.push('Describe the database for me');
  if (kinds.has('stripe')) out.push('Compare revenue with last month');
  const skill = skills.find((s) => bot.skillIds.includes(s.id));
  if (skill) out.push(`Use your “${skill.title}” skill`);

  // Always something that needs nothing bound, so a fresh bot has a first move.
  // Every bot can search and read the web now, connector or not.
  out.push('Compare our three closest competitors');
  out.push('Write a one-page brief');
  out.push('What can you do for me?');

  return [...new Set(out)].slice(0, 4);
}
