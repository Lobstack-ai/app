import { describe, expect, it } from 'vitest';
import type { MessageStructureObject } from 'imapflow';
import { cleanHtml, partsOf, plainOf, previewOf, rootOf, safeFileName, wordsAreEnough, wordsOf } from './message.js';

describe('an email’s HTML', () => {
  it('can run nothing and send nothing', () => {
    const { html } = cleanHtml(
      '<style>b{background:url(https://t.example/a)}</style><script>alert(1)</script><p onclick="x()" style="color:red;background:url(https://t.example/b);position:fixed">Hi</p>' +
        '<form action="https://e.example"><input name=p></form><iframe src="https://e.example"></iframe><a href="javascript:x()">bad</a><a href="https://ok.example/x">ok</a>' +
        '<svg><script>x</script></svg><meta http-equiv=refresh content="0;url=https://e.example"><base href="https://e.example">',
    );
    expect(html).toContain('<p style="color:red">Hi</p>');
    expect(html).toContain('title="https://ok.example/x"');
    expect(html).not.toMatch(/script|onclick|url\(|fixed|<form|<input|<iframe|<svg|<meta|<base|t\.example|e\.example/);
  });

  it('leaves internet pictures out and says so, until they were fetched for the person', () => {
    const raw = '<img src="https://p.example/a.png" alt="A"><img src="//p.example/b.png">';
    const out = cleanHtml(raw);
    expect(out.html).not.toContain('p.example');
    expect(out.left).toEqual(['https://p.example/a.png', 'https://p.example/b.png']);
    const shown = cleanHtml(raw, { remote: new Map([['https://p.example/a.png', 'data:image/png;base64,AAAA']]) });
    expect(shown.html).toContain('src="data:image/png;base64,AAAA"');
    expect(shown.html).not.toContain('p.example');
  });

  it('never offers a picture that is only there to report back', () => {
    for (const px of ['<img src="https://t.example/o.gif" width="1" height="1">', '<img src="https://t.example/o.gif" style="display:none">']) {
      expect(cleanHtml(px)).toEqual({ html: '', left: [] });
    }
  });

  it('shows pictures that came in the email, and only pictures', () => {
    expect(cleanHtml('<img src="cid:one">', { inline: new Map([['one', 'data:image/png;base64,AAAA']]) }).html).toContain('data:image/png');
    expect(cleanHtml('<img src="data:text/html;base64,AAAA"><img src="data:image/svg+xml;base64,AAAA">').html).toBe('');
  });

  it('gives way to plain words only when those say everything', () => {
    expect(wordsAreEnough('<p>Hi <a href="https://a.example/x">https://a.example/x</a></p>', 'Hi https://a.example/x')).toBe(true);
    expect(wordsAreEnough('<p><a href="https://a.example/x">here</a></p>', 'Hi, here')).toBe(false);
    expect(wordsAreEnough('<table></table>', 'Hi')).toBe(false);
    expect(wordsAreEnough('<p>Hi</p>', '')).toBe(false);
  });
});

describe('an email’s words', () => {
  it('come out of HTML as lines', () => {
    expect(plainOf('<title>no</title><style>p{}</style><p>One &amp; two</p><p>Three<br>four</p>')).toBe('One & two\nThree\nfour');
  });
  it('are decoded from the charset they were sent in', async () => {
    const part = { type: 'text/plain', encoding: 'base64', parameters: { charset: 'iso-2022-jp' } } as MessageStructureObject;
    expect((await wordsOf(part, Buffer.from('GyRCJCokT2hsGyhC'))).length).toBeGreaterThan(0);
    const qp = { type: 'text/plain', encoding: 'quoted-printable', parameters: { charset: 'windows-1252' } } as MessageStructureObject;
    expect((await wordsOf(qp, Buffer.from('It=92s on =\r\nThursday'))).trim()).toBe('It’s on Thursday');
  });
  it('preview what is new, not what it answers', () => {
    expect(previewOf('Yes, Thursday.\n\nOn Tuesday, Dana wrote:\n> Which day?')).toBe('Yes, Thursday.');
  });
});

describe('an email’s parts', () => {
  it('are told apart without downloading anything', () => {
    const got = partsOf({
      type: 'multipart/mixed',
      childNodes: [
        { type: 'multipart/alternative', childNodes: [{ part: '1.1', type: 'text/plain' }, { part: '1.2', type: 'multipart/related', childNodes: [{ part: '1.2.1', type: 'text/html' }, { part: '1.2.2', type: 'image/png', id: '<pic>', size: 10 }] }] },
        { part: '2', type: 'application/pdf', disposition: 'attachment', dispositionParameters: { filename: 'a.pdf' }, encoding: 'base64', size: 1000 },
        { part: '3', type: 'text/plain', disposition: 'attachment', dispositionParameters: { filename: 'notes.txt' }, size: 5 },
      ],
    });
    expect([got.text?.part, got.html?.part, [...got.inline.keys()]]).toEqual(['1.1', '1.2.1', ['pic']]);
    expect(got.attachments.map((a) => [a.part, a.name])).toEqual([['2', 'a.pdf'], ['3', 'notes.txt']]);
  });
  it('belong to the conversation that began it', () => {
    expect(rootOf({ messageId: '<c@x>', inReplyTo: '<b@x>', references: '<a@x> <b@x>' })).toBe('<a@x>');
    expect(rootOf({ messageId: '<c@x>', inReplyTo: '<b@x>' })).toBe('<b@x>');
    expect(rootOf({ messageId: '<c@x>' })).toBe('<c@x>');
  });
});

describe('a name a stranger gave a file', () => {
  it('stays inside the folder and says what it is', () => {
    expect(safeFileName('../../.ssh/authorized_keys')).toBe('_.._.ssh_authorized_keys');
    expect(safeFileName('C:\\Windows\\evil.exe')).toBe('C__Windows_evil.exe');
    expect(safeFileName('invoice\u202Efdp.exe')).toBe('invoicefdp.exe');
    expect(safeFileName('CON.txt')).toBe('_CON.txt');
    expect(safeFileName(' ... ')).toBe('Attachment');
    expect(safeFileName(`${'a'.repeat(300)}.pdf`)).toMatch(/^a{100}\.pdf$/);
  });
});
