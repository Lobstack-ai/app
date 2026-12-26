import type { CodeLang, CodePackage } from '@harness/core';

/** Adding and taking out one line in the file where a language lists its packages. Nothing is downloaded until the project's own tools do it. */
export const MANIFEST: Record<CodeLang, string> = { TypeScript: 'package.json', Python: 'requirements.txt', Rust: 'Cargo.toml', Go: 'go.mod' };

const quoted = (name: string): string => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
type Lists = { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };

export function hasPackage(x: Pick<CodePackage, 'name' | 'lang'>, text: string): boolean {
  if (x.lang === 'TypeScript') {
    try {
      const j = JSON.parse(text || '{}') as Lists;
      return x.name in { ...j.dependencies, ...j.devDependencies };
    } catch {
      return false;
    }
  }
  return new RegExp(lineOf(x), 'm').test(text);
}
const lineOf = (x: Pick<CodePackage, 'name' | 'lang'>): string =>
  x.lang === 'Python' ? `^${quoted(x.name)}(?![\\w.-]).*$` : x.lang === 'Rust' ? `^${quoted(x.name)}\\s*=.*$` : `^\\s*(?:require\\s+)?${quoted(x.name)}\\s+v\\S+.*$`;

/** The file with the package in it, or out of it. Null when it can't be read safely. */
export function withPackage(x: CodePackage, text: string | null, on: boolean): string | null {
  const was = text ?? '';
  if (x.lang === 'TypeScript') {
    let j: Lists & Record<string, unknown>;
    try {
      j = JSON.parse(was || '{}') as typeof j;
    } catch {
      return null;
    }
    if (on) j.dependencies = Object.fromEntries(Object.entries({ ...j.dependencies, [x.name]: `^${x.version}` }).sort(([a], [b]) => a.localeCompare(b)));
    else {
      delete j.dependencies?.[x.name];
      delete j.devDependencies?.[x.name];
    }
    const indent = /^([ \t]+)"/m.exec(was)?.[1] ?? '  ';
    return `${JSON.stringify(j, null, indent)}\n`;
  }
  const out = was.replace(new RegExp(`${lineOf(x)}\\n?`, 'm'), '');
  if (!on) return out;
  const ended = out && !out.endsWith('\n') ? `${out}\n` : out;
  if (x.lang === 'Python') return `${ended}${x.name}==${x.version}\n`;
  if (x.lang === 'Rust') {
    const line = `${x.name} = "${x.version}"\n`;
    return /^\[dependencies\]\s*$/m.test(ended) ? ended.replace(/^\[dependencies\][^\S\n]*\n?/m, `[dependencies]\n${line}`) : `${ended}${ended ? '\n' : ''}[dependencies]\n${line}`;
  }
  // A go.mod starts with the module's own name: without one there is nothing to add to.
  return /^module\s/m.test(ended) ? `${ended}\nrequire ${x.name} ${x.version}\n` : null;
}
