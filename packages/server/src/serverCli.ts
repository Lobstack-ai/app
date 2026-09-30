import { resolveDataDir, resolveOwnerName } from './config.js';
import { PeopleError, PeopleStore } from './people.js';

/**
 * `lobstack-server` -- looking after who can use a shared server, from the
 * machine it runs on.
 *
 *   lobstack-server token add <name> [--admin]
 *   lobstack-server token list
 *   lobstack-server token revoke <name>
 *
 * It edits the same `people.json` the running daemon reads, so nothing needs
 * restarting: a new token works on its first connection and a revoked one
 * stops working within seconds, open windows included. In the Docker image,
 * run it with `docker compose exec harness lobstack-server token add maaz`.
 *
 * The token is printed once, by `add`, and never again. Only its hash is kept.
 */

const USAGE = `Usage:
  lobstack-server token add <name> [--admin]   Give someone access. Prints their token once.
  lobstack-server token list                   Who has access, and when they last used it.
  lobstack-server token revoke <name>          Take someone's access away.

Options:
  --data-dir=<path>   The server's data folder (default: HARNESS_DATA_DIR, then the usual place).
  --admin             With "add": they can also add and remove people. Otherwise they are a member.
`;

export interface CliOutput {
  out: (line: string) => void;
  err: (line: string) => void;
}

const console_: CliOutput = {
  out: (line) => process.stdout.write(`${line}\n`),
  err: (line) => process.stderr.write(`${line}\n`),
};

/** Runs one command and returns the exit code. Exported for the tests. */
export function runCli(argv: string[], io: CliOutput = console_): number {
  const flags = argv.filter((a) => a.startsWith('--'));
  const words = argv.filter((a) => !a.startsWith('--'));
  const [area, verb, ...rest] = words;

  if (area !== 'token' || !verb || flags.includes('--help')) {
    (area === undefined || flags.includes('--help') ? io.out : io.err)(USAGE);
    return area === undefined || flags.includes('--help') ? 0 : 2;
  }

  const people = new PeopleStore(resolveDataDir(flags), { ownerName: resolveOwnerName(flags) });
  const name = rest.join(' ').trim();

  try {
    switch (verb) {
      case 'add': {
        if (!name) {
          io.err('Say who: lobstack-server token add <name>');
          return 2;
        }
        const { person, token } = people.add(name, flags.includes('--admin') ? 'admin' : 'member');
        io.out(`Added ${person.name} (${person.role}).`);
        io.out('');
        io.out(`  ${token}`);
        io.out('');
        io.out('This is the only time the token is shown. Send it to them privately.');
        io.out('They paste it, with the server address, into Settings › Where it runs.');
        return 0;
      }
      case 'list': {
        const list = people.list();
        io.out(`${people.ownerName} (admin) · the server's own token`);
        if (list.length === 0) {
          io.out('Nobody else has access yet. Add someone with: lobstack-server token add <name>');
          return 0;
        }
        for (const p of list) {
          io.out(
            `${p.name} (${p.role}) · added ${p.createdAt.slice(0, 10)} · ` +
              (p.lastUsedAt ? `last used ${p.lastUsedAt.slice(0, 16).replace('T', ' ')} UTC` : 'not used yet'),
          );
        }
        return 0;
      }
      case 'revoke': {
        if (!name) {
          io.err('Say who: lobstack-server token revoke <name>');
          return 2;
        }
        if (!people.revoke(name)) {
          io.err(`${name} has no access to remove.`);
          return 1;
        }
        io.out(`${name} no longer has access. Any window they have open closes within a few seconds.`);
        return 0;
      }
      default:
        io.err(USAGE);
        return 2;
    }
  } catch (err) {
    io.err(err instanceof PeopleError ? err.message : `That did not work: ${err instanceof Error ? err.message : String(err)}`);
    return 1;
  }
}

const invokedDirectly =
  process.argv[1] !== undefined && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/'));

if (invokedDirectly) {
  process.exit(runCli(process.argv.slice(2)));
}
