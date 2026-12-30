import type { CSSProperties } from 'react';
import type { Deck, SlideBox } from '../../lib/preview/ooxml.js';
import { defaultSize } from '../../lib/preview/officeNames.js';

/** EMU per point. */
const EMU_PT = 12700;

/**
 * A deck, slide by slide.
 *
 * Every box is placed where the file puts it, in percentages of the slide, and
 * type is sized in container units (`cqw`) so a slide reads the same at any
 * width. Colours are the file's own -- fills, text, background -- because a
 * deck's design is its content; the app's palette is only the frame around it.
 * Anything the reader cannot place (a chart, SmartArt) is simply absent, and
 * the Outline view has every word regardless.
 */
export function SlidesView({ deck, outline }: { deck: Deck; outline: boolean }): JSX.Element {
  if (!deck.slides.length) return <p className="artv__handoff">This deck has no slides.</p>;
  if (outline) {
    return (
      <ol className="deck-outline">
        {deck.slides.map((s) => (
          <li key={s.index}>
            <p className="deck-outline__title">{s.title || `Slide ${s.index}`}</p>
            <ul>
              {s.boxes
                .filter((b) => b.kind === 'text' && b.role !== 'title' && b.role !== 'ctrTitle')
                .flatMap((b) => b.paragraphs)
                .map((p) => p.runs.map((r) => r.text).join('').trim())
                .filter(Boolean)
                .map((t, i) => (
                  <li key={i}>{t}</li>
                ))}
              {s.boxes.flatMap((b) => (b.kind === 'table' ? (b.rows ?? []) : [])).map((row, i) => (
                <li key={`t${i}`}>{row.join(' · ')}</li>
              ))}
            </ul>
            {s.notes ? <p className="deck-outline__notes">{s.notes}</p> : null}
          </li>
        ))}
      </ol>
    );
  }
  return (
    <div className="deck">
      {deck.slides.map((s) => (
        <figure key={s.index} className="deck__item">
          <div
            className="deck__slide"
            style={{
              aspectRatio: `${deck.width} / ${deck.height}`,
              ...(s.background ? { background: s.background } : {}),
            }}
          >
            {s.boxes.map((b, i) => (
              <Box key={i} box={b} deckWidth={deck.width} deckHeight={deck.height} />
            ))}
          </div>
          <figcaption className="deck__num">{s.index}</figcaption>
        </figure>
      ))}
    </div>
  );
}

function Box({ box, deckWidth, deckHeight }: { box: SlideBox; deckWidth: number; deckHeight: number }): JSX.Element {
  const pct = (v: number, of: number): string => `${((v / of) * 100).toFixed(3)}%`;
  const place: CSSProperties = {
    left: pct(box.x, deckWidth),
    top: pct(box.y, deckHeight),
    width: pct(box.w, deckWidth),
    height: pct(box.h, deckHeight),
  };
  /* Points to container-width units: one slide width is 100cqw. */
  const size = (pt: number): string => `${((pt * EMU_PT) / deckWidth) * 100}cqw`;

  if (box.kind === 'image') {
    return <img className="deck__pic" style={place} src={box.src} alt="" />;
  }
  if (box.kind === 'table') {
    return (
      <div className="deck__box" style={place}>
        <table className="deck__table" style={{ fontSize: size(12) }}>
          <tbody>
            {(box.rows ?? []).map((row, i) => (
              <tr key={i}>
                {row.map((c, j) => (i === 0 ? <th key={j}>{c}</th> : <td key={j}>{c}</td>))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  const fallback = defaultSize(box.role);
  return (
    <div
      className={`deck__box deck__box--${box.anchor}`}
      style={{
        ...place,
        ...(box.fill ? { background: box.fill } : {}),
        ...(box.line ? { outline: `1px solid ${box.line}` } : {}),
      }}
    >
      {box.paragraphs.map((p, i) => (
        <p
          key={i}
          className={`deck__p${p.bullet ? ' is-bullet' : ''}`}
          style={{
            textAlign: p.align,
            fontSize: size(p.runs.find((r) => r.size)?.size ?? fallback),
            ...(p.level ? { paddingLeft: `${p.level * 1.2}em` } : {}),
          }}
        >
          {p.runs.length === 0 ? ' ' : null}
          {p.runs.map((r, j) =>
            r.text === '\n' ? (
              <br key={j} />
            ) : (
              <span
                key={j}
                style={{
                  ...(r.bold || box.role === 'title' || box.role === 'ctrTitle' ? { fontWeight: 600 } : {}),
                  ...(r.italic ? { fontStyle: 'italic' } : {}),
                  ...(r.size ? { fontSize: size(r.size) } : {}),
                  ...(r.colour ? { color: r.colour } : {}),
                }}
              >
                {r.text}
              </span>
            ),
          )}
        </p>
      ))}
    </div>
  );
}
