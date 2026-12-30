import { BrandTile, hasBrand } from './Brand.js';
import logos from './modelLogos.json';
import { p } from './p.js';

/**
 * A model company's own logo. The best known have a tile in their own color
 * (Brand.tsx). The rest are the marks models.dev and LobeHub Icons keep, drawn
 * in ink on a plain tile (THIRD_PARTY_NOTICES.md). Without one, its initial.
 */
const HAS = new Set(logos.has);
const COLOR = new Set<string>(logos.color);
const BRAND: Record<string, string> = { anthropic: 'claude', google: 'googlegemini', xai: 'spacexsi', mistral: 'mistralai', kimi: 'kimi-code-plan-global', 'ollama-cloud': 'ollama', 'minimax-coding-plan': 'minimax', 'stepfun-ai-step-plan': 'stepfun-ai', 'github-copilot': 'githubcopilot', 'nousresearch': 'hermes' };

export function CompanyLogo({ id, name = '', size = 18 }: { id: string; name?: string; size?: number }): JSX.Element {
  const brand = BRAND[id] ?? id;
  if (hasBrand(brand)) return <BrandTile k={brand} size={size} />;
  const box = { width: size, height: size, borderRadius: Math.round(size * 0.24) };
  const logo = HAS.has(id) ? id : brand;
  if (!HAS.has(logo))
    return (
      <span className={`${p('st-tile')} os-clogo`} style={{ ...box, fontSize: Math.round(size * 0.42) }} aria-hidden="true">
        {(name || id)[0]?.toUpperCase()}
      </span>
    );
  const inside = Math.round(size * 0.58);
  const file = `url("/models/${logo}.svg")`;
  return (
    <span className={`${p('st-tile')} os-clogo`} style={box} aria-hidden="true">
      <i style={{ width: inside, height: inside, ...(COLOR.has(logo) ? { background: `center / contain no-repeat ${file}` } : { maskImage: file, WebkitMaskImage: file }) }} data-ink={COLOR.has(logo) ? undefined : ''} />
    </span>
  );
}
