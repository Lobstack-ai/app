import { Fragment } from 'react';

/**
 * Plain text where `backticked` spans read as code: the labels of exact calls
 * ("Edit `notes/draft.md`") and the one-line system notes that quote them.
 * No other markdown; an unpaired backtick stays as typed.
 */
export function CodeText({ text }: { text: string }): JSX.Element {
  const parts = text.split('`');
  if (parts.length < 3) return <>{text}</>;
  const closed = parts.length % 2 === 1;
  return (
    <>
      {parts.map((p, i) => {
        const last = i === parts.length - 1;
        if (i % 2 === 1 && !(last && !closed)) return <code key={i}>{p}</code>;
        return <Fragment key={i}>{i % 2 === 1 ? `\`${p}` : p}</Fragment>;
      })}
    </>
  );
}
