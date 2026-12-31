import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Listing } from './listings.js';
import { Cards } from './parts.js';

/* Ratings are read from the outside. */
vi.mock('./Ratings.js', () => ({ Rated: () => null }));

const one = (id: string, photo?: string): Listing => ({ id, name: id, line: 'Does it', kind: 'Agent', shelf: 'agents', sub: 'Code', touch: [], mark: { k: 'letter', tone: 'blue' }, ...(photo ? { photo } : {}) }) as unknown as Listing;
const draw = (...list: Listing[]): string => renderToStaticMarkup(<Cards list={list} act={() => ({ label: 'Get' })} onOpen={() => {}} />);

describe('cards side by side in the Store', () => {
  it('shows no photograph when a card beside it has none', () => {
    const html = draw(one('Keeper', 'keeper'), one('Review'));
    expect(html).not.toContain('os-pcard');
    expect(html).not.toContain('/store/robots/');
  });
  it('shows them when every card has one', () => {
    expect(draw(one('Keeper', 'keeper'), one('Cell', 'cell')).match(/os-pcard/g)).toHaveLength(2);
  });
});
