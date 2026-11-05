import { describe, expect, it } from 'vitest';
import { AGENT_NAME_MAX, checkAgentName } from './agentName.js';

const bots = [
  { id: 'b1', name: 'Help Desk' },
  { id: 'b2', name: 'Ledger' },
];

describe('renaming an agent from the header (UX 7)', () => {
  it('saves a new name, tidied', () => {
    expect(checkAgentName('  Iris   the  helper ', 'b1', bots)).toEqual({ kind: 'ok', name: 'Iris the helper' });
  });

  it('closes without saving when nothing changed or the field is blank', () => {
    expect(checkAgentName('Help Desk', 'b1', bots)).toEqual({ kind: 'same' });
    expect(checkAgentName('   ', 'b1', bots)).toEqual({ kind: 'same' });
  });

  it('says so when another agent has the name, whatever the case', () => {
    expect(checkAgentName('ledger', 'b1', bots)).toEqual({ kind: 'taken', name: 'ledger' });
  });

  it('a change of case of its own name is a rename, not a clash', () => {
    expect(checkAgentName('help desk', 'b1', bots)).toEqual({ kind: 'ok', name: 'help desk' });
  });

  it('refuses a name that is too long', () => {
    expect(checkAgentName('x'.repeat(AGENT_NAME_MAX + 1), 'b1', bots)).toEqual({ kind: 'long' });
  });
});
