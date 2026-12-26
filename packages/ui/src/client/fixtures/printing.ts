import { parsePrintTarget, type Approval, type Printers, type PrintJobAsk } from '@harness/core';
import { demoFiles } from './computerFiles.js';

/** Printing in sample mode: real pages of plain words, and a printer that takes a few seconds a page. */

const words = (html: string): string[] =>
  html
    .replace(/^[\s\S]*<body[^>]*>/, '')
    .replace(/<\/(p|h\d|tr|li|div|pre)>|<br\s*\/?>/g, '\n')
    .replace(/<\/t[dh]>/g, '   ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .split('\n');
const plain = (s: string): string => s.replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/[^\x20-\x7e]/g, '-').replace(/[\\()]/g, '\\$&');

/** The smallest PDF that holds words, in the font every reader has. */
export function samplePdf(lines: readonly string[], land = false): string {
  const [w, h] = land ? [792, 612] : [612, 792];
  const wide = land ? 110 : 82;
  const all = lines.flatMap((l) => (l.length <= wide ? [l] : (l.match(new RegExp(`.{1,${wide}}(\\s|$)|.{${wide}}`, 'g')) ?? [l])));
  const per = Math.floor((h - 108) / 18);
  const sheets = Array.from({ length: Math.max(1, Math.ceil(all.length / per)) }, (_, i) => all.slice(i * per, (i + 1) * per));
  const objs: string[] = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Count ${sheets.length} /Kids [${sheets.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] >>`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  sheets.forEach((s, i) => {
    const draw = `BT /F 12 Tf 18 TL 54 ${h - 66} Td ${s.map((l, j) => `${i === 0 && j < 2 ? `/F ${j === 0 ? 20 : 12} Tf ` : ''}(${plain(l)}) Tj T*`).join(' ')} ET`;
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /Font << /F 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`, `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
  });
  let out = '%PDF-1.4\n';
  const at = objs.map((o, i) => {
    const from = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return from;
  });
  const start = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;
  return btoa(out);
}

let seq = 0;
const made = new Map<string, string>();
const ready = (name: string, pdf: string): { id: string; name: string; pdf: string } => {
  const id = String((seq += 1)).padStart(24, '0');
  made.set(id, pdf);
  return { id, name, pdf };
};
async function ofFile(path: string): Promise<{ id: string; name: string; pdf: string }> {
  const name = path.split('\\').pop() ?? path;
  const got = (await demoFiles('files.read', { path })) as { base64: string };
  if (got.base64.startsWith('JVBERi')) return ready(name, got.base64);
  const text = new TextDecoder().decode(Uint8Array.from(atob(got.base64), (c) => c.charCodeAt(0)));
  if (text.includes('\u0000')) throw new Error(`${name} isn’t something that prints. It opens in the app that made it.`);
  return ready(name, samplePdf(text.split('\n').map((l) => l.replace(/^#+ |\*\*/g, '').replace(/^- \[x\]/, '[x]').replace(/^- \[ \]/, '[  ]').replace(/,(?=\S)/g, name.endsWith('.csv') ? '      ' : ','))));
}

export async function demoPrint(method: string, p: Record<string, unknown>, prints: Printers, approvals: readonly Approval[]): Promise<unknown> {
  await new Promise((ok) => setTimeout(ok, 250));
  switch (method) {
    case 'print.make':
      if (typeof p['html'] === 'string') return ready(String(p['name']), samplePdf(words(p['html']), p['html'].includes('size:landscape')));
      if (p['tab']) return ready('Web page', samplePdf(['A web page', '', 'In sample mode the page itself isn’t printed.']));
      return ofFile(String(p['path']));
    case 'print.asked': {
      const a = approvals.find((x) => x.id === p['approvalId']);
      const t = parsePrintTarget(a?.target ?? '');
      if (!a || !t) throw new Error('That isn’t about printing.');
      const to = prints.printers.find((x) => x.name === t.printer);
      return { ...(await ofFile(t.path)), printer: to?.id ?? '', copies: Number(/Copies: (\d+)/.exec(a.detail)?.[1] ?? 1), color: false, ok: to?.agents === true };
    }
    case 'print.side':
      return { id: String((seq += 1)).padStart(24, '0') };
    case 'print.save':
      return demoFiles('files.add', { folder: String(p['folder']), name: `${String(p['name'])}.pdf`, base64: made.get(String(p['id'])) ?? samplePdf([String(p['name']), '', 'A sample of the pages you laid out.']), done: true as unknown as string });
    default: {
      const job = p as unknown as PrintJobAsk;
      const to = prints.printers.find((x) => x.id === job.printer);
      if (!to) throw new Error('That printer isn’t there any more.');
      feed(to, job.name);
      return structuredClone(prints);
    }
  }
}
/** Its pages come out after a while, unless it is waiting for somebody. */
export function feed(to: Printers['printers'][number], name: string): void {
  const job = { id: String(Date.now() + (seq += 1)), name, status: to.jobs.length ? 'Waiting' : 'Printing' };
  to.jobs.push(job);
  const out = (): void => {
    if (!to.jobs.includes(job)) return;
    if (to.bad || job.status === 'Paused' || to.jobs[0] !== job) return void setTimeout(out, 1000);
    to.jobs.shift();
    if (to.jobs[0]?.status === 'Waiting') to.jobs[0].status = 'Printing';
  };
  setTimeout(out, 9000);
}
