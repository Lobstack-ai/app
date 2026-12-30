import { parentPort, workerData } from 'node:worker_threads';

/*
 * Text out of a PDF or an OOXML document, in a worker thread.
 *
 * WHY A WORKER AND NOT A FUNCTION. PDF parsing is CPU-bound and can take
 * seconds on a large file. Run in-process it blocks the daemon's event loop,
 * which means every open thread in every window stops streaming while somebody
 * uploads a 200-page report. The daemon is one process serving every workspace;
 * there is nowhere for that stall to hide.
 *
 * This file is the whole worker. It receives bytes, answers with text or an
 * error, and exits. It deliberately has no access to the store, the bus or the
 * vault: it parses a hostile file format, which is exactly the code that should
 * not be able to reach anything.
 */

interface Job {
  kind: 'pdf' | 'ooxml';
  bytes: Uint8Array;
}

/**
 * Text from the XML parts of an OOXML file.
 *
 * docx, xlsx and pptx are all zip archives of XML, so one path covers three
 * formats -- which is why this is `fflate` plus a small stripper rather than
 * `mammoth`, which does docx alone and costs more to get it.
 *
 * The stripper is not an XML parser and does not need to be. Every text run in
 * OOXML is inside an element; taking the text nodes and discarding the tags
 * gives the words in document order, which is the entire requirement. An
 * actual parser here would be a second hostile-input surface for no gain.
 */
async function ooxmlText(bytes: Uint8Array): Promise<string> {
  /* Dynamic import, not require: this worker is ESM and `require` is simply
     not defined in it. */
  const { unzipSync, strFromU8 } = await import('fflate');
  const files = unzipSync(bytes);
  /*
   * Only the parts that hold words, and in a stable order. Everything else in
   * the archive is styles, relationships, fonts and media -- and
   * `sharedStrings` is where every cell's text in an xlsx actually lives.
   */
  const wanted = Object.keys(files)
    .filter(
      (name) =>
        /^word\/document\.xml$/.test(name) ||
        /^word\/(header|footer)\d*\.xml$/.test(name) ||
        /^xl\/sharedStrings\.xml$/.test(name) ||
        /^ppt\/slides\/slide\d+\.xml$/.test(name),
    )
    .sort();

  const out: string[] = [];
  for (const name of wanted) {
    const xml = strFromU8(files[name] as Uint8Array);
    const text = xml
      /* Paragraph and row ends become newlines before the tags go, or every
         paragraph in the document runs into the next one as one long line. */
      .replace(/<\/w:p>|<\/a:p>|<\/w:tr>/g, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      /* Ampersand LAST, or `&amp;lt;` decodes twice into a tag. */
      .replace(/&amp;/g, '&');
    if (text.trim()) out.push(text);
  }
  return out.join('\n');
}

async function pdfText(bytes: Uint8Array): Promise<string> {
  const { extractText, getDocumentProxy } = await import('unpdf');
  const doc = await getDocumentProxy(bytes);
  const { text } = await extractText(doc, { mergePages: true });
  return Array.isArray(text) ? text.join('\n') : text;
}

async function run(): Promise<void> {
  const job = workerData as Job;
  try {
    const text = job.kind === 'pdf' ? await pdfText(job.bytes) : await ooxmlText(job.bytes);
    parentPort?.postMessage({ ok: true, text });
  } catch (err) {
    parentPort?.postMessage({
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

void run();
