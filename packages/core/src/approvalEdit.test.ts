import { describe, expect, it } from 'vitest';
import { editableWords, editedArgs, withEdits } from './approvalEdit.js';

const mail = { to: 'priya@acme.example', subject: 'Thursday', body: 'Hi Priya' };

describe('changing the words before a yes', () => {
  it('finds the subject and the message, by the tool’s own names', () => {
    expect(editableWords('resend/send-email', mail)).toEqual({ subject: 'subject', body: 'body' });
    expect(editableWords('chat_postMessage', { channel: 'C1', text: 'hello' })).toEqual({ body: 'text' });
  });
  it('leaves everything that is not words alone', () => {
    expect(editableWords('create_payment', { amount: 5, title: 'x' })).toBeNull();
    expect(editableWords('send_money', { to: 'x', amount: 4 })).toBeNull();
    expect(editableWords('send', 'hi')).toBeNull();
  });
  it('does not offer it when the same words also go out as HTML', () => {
    expect(editableWords('send_email', { ...mail, html: '<p>Hi</p>' })).toBeNull();
  });
  it('changes only the words, never who gets them', () => {
    const w = editableWords('send_email', mail)!;
    const e = editedArgs(w, mail, { subject: 'Thursday', body: 'Hello Priya' });
    expect(e).toEqual({ body: 'Hello Priya' });
    expect(withEdits(mail, e!)).toEqual({ ...mail, body: 'Hello Priya' });
    expect(editedArgs(w, mail, { subject: 'Thursday', body: 'Hi Priya' })).toBeNull();
  });
});
