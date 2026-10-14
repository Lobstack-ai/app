import type { Bot, Channel, Id } from '@harness/core';
import type { Store } from '@harness/store';

/**
 * Where a run nobody started should put its thread.
 *
 * A routine or a trigger can name a channel. It is used only while it still
 * makes sense: the channel exists, is not archived, and the bot is still a
 * member of it -- a bot removed from #ops must not keep posting there because
 * a routine remembered it. Otherwise the answer is the bot's own DMs, which is
 * where every routine and trigger posted before they could choose.
 */
export function channelFor(store: Store, bot: Bot, postChannelId: Id | null | undefined): Channel {
  if (postChannelId) {
    const channel = store.channels.get(postChannelId);
    if (channel && !channel.archived && channel.kind === 'channel' && channel.memberBotIds.includes(bot.id)) {
      return channel;
    }
  }
  return store.channels.dmFor(bot.id, bot.name);
}

/** Why a channel cannot be posted to by this bot, or null when it can. */
export function channelProblem(store: Store, botId: Id, postChannelId: Id | null | undefined): string | null {
  if (!postChannelId) return null;
  const channel = store.channels.get(postChannelId);
  if (!channel || channel.archived) return 'That channel does not exist any more.';
  if (channel.kind !== 'channel') return 'Choose a channel, or leave it empty for the agent’s direct messages.';
  if (!channel.memberBotIds.includes(botId)) return `The agent is not in #${channel.name.replace(/^#/, '')}. Add it there first.`;
  return null;
}
