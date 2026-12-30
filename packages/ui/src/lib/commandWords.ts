/**
 * A command in one line, without the walk to its folder in front: an agent's
 * `cd "C:/Users/…/wt/th_…" && git show main` is `git show main` to a person.
 * For a title or a list. The card that asks shows the whole command, always.
 */
export function commandWords(command: string): string {
  const flat = command.replace(/\s+/g, ' ').trim();
  const rest = flat.replace(/^(?:Run |\$ )?cd (?:"[^"]*"|'[^']*'|\S+) ?(?:&&|;) ?/, '');
  return rest || flat;
}
