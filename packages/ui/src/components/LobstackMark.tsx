import './lobstackmark.css';

/**
 * Lobstack's symbol, the Drift (approved 2026-12-25).
 *
 * One flat shape in the color of the words around it: never a gradient, never
 * stretched, turned or recolored. The drawing is the logo kit's own small-size
 * cut (public/desktop/drift.svg), used as a mask, so it is sharp at any zoom
 * and follows the theme without a second file.
 */
export function LobstackMark({
  size = 24,
  title,
  className = '',
}: {
  size?: number;
  /** The accessible name. Leave empty only where the mark is decoration. */
  title?: string;
  className?: string;
}): JSX.Element {
  return <span className={`lmark ${className}`.trim()} style={{ width: size, height: size }} {...(title ? { role: 'img', 'aria-label': title } : { 'aria-hidden': true })} />;
}
