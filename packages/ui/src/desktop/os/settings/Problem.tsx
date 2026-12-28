import { useState } from 'react';
import type { Glyph } from '../../glyphs.js';
import { G, p } from '../../p.js';
import { Btn } from '../../parts.js';
import { Scard, Sh3, Srow } from './rows.js';
import { Over } from './sheets.js';

/** Try a Problem, reached from Help: what LobstackOS says and does when something goes wrong. Nothing is touched. */

interface Trouble {
  name: string;
  note: string;
  title: string;
  says: string;
  safe: readonly string[];
}
const t = (name: string, note: string, title: string, says: string, ...safe: string[]): Trouble => ({ name, note, title, says, safe });
const GROUPS: ReadonlyArray<readonly [string, readonly Trouble[]]> = [
  ['Empty', [
    t('A brand-new computer', 'No agents, mail, files or receipts yet', 'No agents yet', 'Every window says what goes in it and has the one button that starts it.', 'Nothing runs until you make an agent'),
    t('All caught up', 'Nothing to approve, inbox empty', 'Nothing needs you', 'Approvals and Mail say so, and the top bar goes quiet.', 'Agents keep working'),
  ]],
  ['Internet and Accounts', [
    t('Lose the internet', 'Local agents keep working, others wait', 'You’re offline', 'The top bar shows it. Agents with a model on this computer carry on. A job that needs the cloud stops with the reason, and you can start it again.', 'Nothing was sent twice', 'What you typed is still here'),
    t('Slow internet', 'What shows while pages load', 'Still loading', 'A page keeps its shape while it loads, and shows what has come so far. You can stop it or go back at any time.', 'Agents wait a little longer before they give up'),
    t('Mail is logged out', 'You can still read what’s here', 'Log in to your mail again', 'Mail keeps the emails it has and asks for the login once.', 'Your emails are still here', 'Drafts are saved'),
    t('Calendar can’t sync', 'Shows the last copy', 'This is the last copy', 'Calendar shows when it last heard from the account and tries again by itself.', 'Your events are still here'),
    t('A site that isn’t there', 'A misspelled address', 'Can’t find that site', 'Browser says so and offers a search for what you typed.', 'Nothing was sent'),
    t('A site that isn’t safe', 'A fake payment page', 'This site may not be who it says', 'Browser stops before it opens. An agent never goes past this page by itself.', 'No password was filled in'),
    t('The Store isn’t answering', 'Our fault, not your internet', 'The Store isn’t answering', 'What you have installed still works. Try again in a few minutes.', 'Your apps and agents still work'),
    t('The project’s computer is gone', 'Lobstack Code keeps your edits', 'Can’t reach the project’s computer', 'Lobstack Code keeps trying, and says so at the top of the window.', 'Your edits are still here, and nothing is written over'),
  ]],
  ['Agents and Money', [
    t('An agent gets stuck', 'It hangs on one page', 'An agent stopped by a problem', 'Its dot changes, its page says what happened, and you can start it again or change the job.', 'Its receipt shows every step'),
    t('A plan runs out', 'Finish with a local model, or wait', 'Your plan is used up', 'The job stops at a safe step. Pick another plan or a model on this computer, or wait until it fills up.', 'What it did so far is kept'),
    t('A payment is declined', 'You said yes, the other side said no', 'The payment didn’t go', 'Its receipt says why. Nothing is tried again without a new yes from you.', 'No money left your wallet'),
    t('A bill changes after your yes', 'Your yes is void, and it asks again', 'This isn’t what you approved', 'A yes is for one exact thing. When the amount or the name changes, the agent has to ask again.', 'Nothing was paid'),
    t('An email bounces', 'The address doesn’t exist', 'That email came back', 'It shows in Mail, in the same conversation.', 'Your words are saved'),
  ]],
  ['This Computer', [
    t('An app crashes', 'A window stops unexpectedly', 'This window stopped', 'Only that window stops. Reopen it, or send a report you read first.', 'Agents keep working', 'Drafts are saved'),
    t('A file is damaged', 'Yesterday’s copy is still good', 'This file can’t be opened', 'Backup can bring back the last copy that was good. The damaged one stays until you delete it.', 'Your other files are fine'),
    t('A drive is unplugged', 'The one with your backups', 'The backup drive isn’t plugged in', 'Backup says so. The next one runs by itself when the drive is back.', 'The backups you have are safe'),
    t('The printer runs out of paper', 'It waits, then carries on by itself', 'The printer is out of paper', 'Printers and Scanners shows which page it stopped at. Add paper and it carries on.', 'No page is lost'),
    t('The printer is turned off', 'Your pages wait for it', 'The printer is off', 'Your pages wait. They print when it is on again, or you can cancel them under Printers and Scanners.', 'No page is lost'),
    t('The disk fills up', 'Little room left', 'This computer is almost full', 'Work shows what takes the room, under Storage.', 'Nothing is deleted by itself'),
    t('The battery runs low', 'Below 20%', 'Agents wait for power', 'Jobs that are running finish. New ones wait until you plug in, unless you chose Keep Going in Power and Battery.', 'Nothing is lost'),
    t('An update fails', 'The version you have stays', 'The update didn’t install', 'You stay on the version you have, and LobstackOS Update says what went wrong.', 'Your files and agents were not touched'),
    t('Recovery', 'If the computer won’t start', 'Start again from a backup', 'Install LobstackOS on any computer, choose Move Your Things in Backup, and type your recovery words.', 'Your files, agents and receipts come back as they were'),
    t('Plug in a second screen', 'Drag windows across, then unplug it', 'A new screen', 'Your computer puts it beside this one. Settings, under Display, moves it and says what it shows.', 'Windows come back when you unplug it'),
  ]],
];

export function Problem(): JSX.Element {
  const [on, setOn] = useState<Trouble | null>(null);
  return (
    <>
      <p className={p('muted')} style={{ margin: '0 0 4px' }}>
        See each one, then put it back. Nothing really breaks
      </p>
      {GROUPS.map(([name, list]) => (
        <div key={name}>
          <Sh3>{name}</Sh3>
          <Scard>
            {list.map((x) => (
              <Srow key={x.name} note={x.note} end={<Btn onClick={() => setOn(x)}>Try It</Btn>}>
                {x.name}
              </Srow>
            ))}
          </Scard>
        </div>
      ))}
      {on ? (
        <Over
          title={on.title}
          onClose={() => setOn(null)}
          foot={
            <Btn kind="white" onClick={() => setOn(null)}>
              Put It Back
            </Btn>
          }
        >
          <p>{on.says}</p>
          <ul className={p('sx-safe')}>
            {on.safe.map((s) => (
              <li key={s}>
                <G i={'check' satisfies Glyph} s={14} />
                <span>{s}</span>
              </li>
            ))}
          </ul>
          <small className={p('muted')}>Only a try. Nothing happened to this computer</small>
        </Over>
      ) : null}
    </>
  );
}
