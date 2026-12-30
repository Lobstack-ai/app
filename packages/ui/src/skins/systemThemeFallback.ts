import type { AtRule, Plugin, Root } from 'postcss';

/*
 * The light theme for a light system, before any script has run.
 *
 * tokens.css writes each theme once: the bare `:root` is dark and
 * `:root[data-theme="light"]` is light. skins/appearance.ts sets data-theme
 * before the app renders, resolving "Match system". In the moment before that
 * script runs <html> has no data-theme at all, and a light system would see
 * one dark frame. So the build copies the light block, unchanged, under
 *
 *   @media (prefers-color-scheme: light) { :root:not([data-theme]) { ... } }
 *
 * which stops applying the instant the script sets the attribute. The copy is
 * made here rather than written by hand, so the two can never drift (they did
 * when there were four hand-kept blocks).
 */

export const LIGHT_SELECTOR = ':root[data-theme="light"]';
export const FALLBACK_SELECTOR = ':root:not([data-theme])';
export const FALLBACK_QUERY = '(prefers-color-scheme: light)';

/** Adds the copy after every top-level light block in `root`. */
export function addSystemFallback(root: Root, makeAtRule: (opts: { name: string; params: string }) => AtRule): void {
  const lights = root.nodes.filter((n) => n.type === 'rule' && n.selector.trim() === LIGHT_SELECTOR);
  for (const node of lights) {
    if (node.type !== 'rule') continue;
    const media = makeAtRule({ name: 'media', params: FALLBACK_QUERY });
    media.append(node.clone({ selector: FALLBACK_SELECTOR }));
    node.after(media);
  }
}

/** The PostCSS plugin vite.config.ts runs over every stylesheet. */
export function systemThemeFallback(): Plugin {
  return {
    postcssPlugin: 'lobstack-system-theme-fallback',
    Once(root, { AtRule }) {
      addSystemFallback(root, (opts) => new AtRule(opts));
    },
  };
}
