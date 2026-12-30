/**
 * Maths, typeset by KaTeX once its chunk is in.
 *
 * `trust: false` keeps `\href`, `\url`, `\includegraphics` and friends inert,
 * and `maxExpand` bounds macro expansion so a hostile expression cannot hang
 * the window. A parse error renders as the source in the error colour rather
 * than throwing, so a typo in one equation does not blank a document.
 */
export async function renderMath(el: HTMLElement): Promise<void> {
  const { default: katex } = await import('./katexChunk.js');
  const tex = el.textContent ?? '';
  const display = el.classList.contains('md-math--display');
  katex.render(tex, el, {
    displayMode: display,
    throwOnError: false,
    trust: false,
    strict: 'ignore',
    maxExpand: 500,
    maxSize: 20,
    output: 'htmlAndMathml',
  });
  el.setAttribute('data-tex', '');
  el.setAttribute('title', tex);
}
