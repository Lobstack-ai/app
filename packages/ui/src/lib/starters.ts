import type { Bot, Connector, Repo, Skill } from '@harness/core';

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

  if (repo && repo.state === 'ready') {
    out.push(`Walk me through how ${repo.name} is organised, and where you would start reading.`);
    out.push(`Run the tests in ${repo.name} and tell me what fails and why.`);
  }
  if (kinds.has('github') || kinds.has('gitlab')) {
    out.push('Summarise the open pull requests that need a review from me.');
  }
  if (kinds.has('sentry')) out.push('What are the top new errors this week, and which one should we fix first?');
  if (kinds.has('slack')) out.push('What was decided in Slack this week that I should know about?');
  if (kinds.has('linear')) out.push('Which of my Linear issues are blocked, and on what?');
  if (kinds.has('notion')) out.push('Find our latest planning doc in Notion and list the open decisions.');
  if (kinds.has('postgres') || kinds.has('supabase') || kinds.has('mongodb')) {
    out.push('Describe the database schema and suggest three useful questions to ask of it.');
  }
  if (kinds.has('stripe')) out.push('How did revenue this month compare with last month?');
  const skill = skills.find((s) => bot.skillIds.includes(s.id));
  if (skill) out.push(`Use your “${skill.title}” skill on something I give you — ask me what.`);

  // Always something that needs nothing bound, so a fresh bot has a first move.
  // Every bot can search and read the web now, connector or not.
  out.push('Research the three strongest competitors to us and compare them in a table.');
  out.push('Write a one-page brief on a topic I name, formatted as a document I can share.');
  out.push(`What can you do for me, given how you are set up right now?`);

  return [...new Set(out)].slice(0, 4);
}
