import { describe, expect, it } from 'vitest';
import { searchOrder } from './WebSearchKeys.js';

describe('the web search order, in words', () => {
  const view = (brave: boolean, tavily: boolean, signedIn: boolean) => ({
    brave: { hasKey: brave, keyHint: '' },
    tavily: { hasKey: tavily, keyHint: '' },
    lobstack: { signedIn },
  });

  it('lists only what is set up, in the order the agents try it, with the browser always last', () => {
    expect(searchOrder(view(true, true, true))).toEqual([
      'Brave Search, on your key',
      'Tavily, on your key',
      'Lobstack search, on your Lobstack credit',
      'your agent’s own browser (DuckDuckGo, then Bing)',
    ]);
    expect(searchOrder(view(false, false, false))).toEqual(['your agent’s own browser (DuckDuckGo, then Bing)']);
    expect(searchOrder(null)).toHaveLength(1);
  });
});
