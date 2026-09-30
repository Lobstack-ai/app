/**
 * The fake lobstack.ai over HTTP, for a daemon started by hand (screenshots).
 *
 *   npx tsx src/sync/__fixtures__/serveFake.ts 8886
 *
 * Brandon is the team's owner and Maaz a member; their device keys are
 * lsk_test_brandon and lsk_test_maaz.
 */
import { fakeLobstack } from './fakeLobstack.js';

const port = Number(process.argv[2] ?? '8886');
const fake = fakeLobstack({ team: 'Lobstack Eng' });
fake.person('Brandon', 'owner');
fake.person('Maaz', 'member');
fake.person('Dana', 'viewer');
await fake.listen(port);
console.log(`fake lobstack.ai on http://127.0.0.1:${port}`);
