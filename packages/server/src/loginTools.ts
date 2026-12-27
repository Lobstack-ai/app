/**
 * The agent's three tools for saved logins (logins.ts):
 *
 *   list_logins    which logins this agent may sign in with: id, site, user
 *                  name. Read-only.
 *   request_login  ask the person to save one, in a secure form in the
 *                  conversation; the call WAITS, like request_help. Returns
 *                  the new login's id, site and user name -- never the
 *                  password, which went from the form to the vault.
 *   fill_login     type a saved login into the page the agent's browser is
 *                  on, if that page is the login's site. Approval kind
 *                  `login`: the first time per agent and login it asks.
 *
 * WHAT THE MODEL CAN SEE. The tool results below are built from the list
 * (site, user name, id) and from the browser's answer, which is a sentence
 * the browser has already masked. The password is read from the vault in
 * exactly one place, `fill_login`'s handler, and handed straight to the live
 * socket; nothing returns it.
 *
 * NOBODY WATCHING. `request_login` refuses at once: nobody could fill the form.
 * `fill_login` is decided by the approval gate (core prompt.ts, `login`) -- a
 * login marked "Allow in scheduled runs" may be used, no other -- and checked
 * again here, so an engine that did not ask cannot get round it.
 */

import type { Id, LocalToolSpec, RunStatus } from '@harness/core';
import { parseLoginSite } from '@harness/browser/login-site';
import type { EventBus } from './bus.js';
import type { LiveBrowserHub } from './liveBrowser.js';
import type { LoginVault } from './logins.js';
import { redact } from './vault.js';

const GOING: readonly RunStatus[] = ['queued', 'running', 'awaiting_approval'];
const MAX_REASON = 300;

export const UNATTENDED_LOGIN_REQUEST =
  'Nobody is watching this run, so nobody can fill in a login. Use ask_human to say which site you need ' +
  'a login for and why, then end your turn.';

interface Ctx {
  logins: LoginVault;
  hub: Pick<LiveBrowserHub, 'fill'>;
  bus: Pick<EventBus, 'onAny'>;
  botId: Id;
  threadId: Id;
  /** The run making the call, read at call time: one session serves many runs. */
  run: () => { runId: Id; startedBy: string | null; unattended: boolean };
}

const loginIdOf = (args: unknown): string => {
  const v = (args as { loginId?: unknown } | null)?.loginId;
  return typeof v === 'string' ? v.trim() : '';
};

export function buildLoginTools(ctx: Ctx): LocalToolSpec[] {
  const listLogins: LocalToolSpec = {
    name: 'list_logins',
    description:
      'The website logins the person saved for you to sign in with: each one\'s loginId, site and user name. ' +
      'You never see a password. Call this when a site asks you to sign in; if one is listed for that site, ' +
      'open its sign-in page and call fill_login with its loginId. If none is, call request_login.',
    readOnly: true,
    parameters: { type: 'object', properties: { site: { type: 'string', description: 'Only logins for this site (optional).' } } },
    handler: async (args) => {
      const want = String((args as { site?: unknown } | null)?.site ?? '').trim().toLowerCase();
      const all = ctx.logins.forRun({ startedBy: ctx.run().startedBy });
      const logins = all
        .filter((l) => !want || l.site.includes(want) || want.includes(l.site))
        .map((l) => ({ loginId: l.id, site: l.site, username: l.username, alsoSubdomains: l.includeSubdomains }));
      return {
        ok: true,
        logins,
        result: logins.length
          ? `${logins.length} saved login${logins.length === 1 ? '' : 's'}.`
          : want
            ? `No login is saved for ${want}. Call request_login to ask the person for one.`
            : 'No logins are saved for you. Call request_login when a site needs one.',
      };
    },
  };

  const requestLogin: LocalToolSpec = {
    name: 'request_login',
    description:
      'Ask the person to save a website login for you, in a secure form in this conversation. Use it when a site ' +
      'needs signing in and list_logins has none for it. The person types the user name and password into the ' +
      'form; it is stored encrypted on their computer, and you NEVER see the password -- you get back a loginId to ' +
      'pass to fill_login, with the site and user name. This call WAITS until they save it, skip it, or nobody comes. ' +
      'Never ask for a password in the chat instead.',
    readOnly: true,
    parameters: {
      type: 'object',
      properties: {
        site: { type: 'string', description: 'The site to sign in to, as in its address bar: "trader.example.com".' },
        reason: { type: 'string', description: 'One sentence the person reads: why you need to sign in. E.g. "To download your March statements."' },
      },
      required: ['site', 'reason'],
    },
    intentionFor: (args) => `Ask for a login for ${String((args as { site?: unknown } | null)?.site ?? 'a site').slice(0, 120)}`,
    handler: async (args) => {
      const a = (args as { site?: unknown; reason?: unknown } | null) ?? {};
      const parsed = parseLoginSite(typeof a.site === 'string' ? a.site : '');
      if (!parsed.ok) return { ok: false, error: `${parsed.reason} Pass the site as it appears in the address bar.` };
      const reason = redact(typeof a.reason === 'string' ? a.reason.replace(/\s+/g, ' ').trim() : '').slice(0, MAX_REASON);
      if (!reason) return { ok: false, error: 'Say in one sentence why you need to sign in.' };
      const run = ctx.run();
      if (ctx.logins.never(parsed.label, run)) return { ok: false, error: `The person chose that agents never log in to ${parsed.label}. Carry on without it, or say what you cannot do.` };
      if (run.unattended) return { ok: false, error: UNATTENDED_LOGIN_REQUEST };

      const stop = ctx.bus.onAny((event, data) => {
        if (event !== 'run.updated') return;
        const r = (data as { run?: { id?: Id; status?: RunStatus } }).run;
        if (r?.id === run.runId && r.status && !GOING.includes(r.status)) ctx.logins.cancel(run.runId);
      });
      try {
        const answer = await ctx.logins.ask({ botId: ctx.botId, runId: run.runId, threadId: ctx.threadId, site: parsed.label, reason, startedBy: run.startedBy });
        switch (answer.outcome) {
          case 'saved':
            return {
              ok: true,
              outcome: 'saved',
              loginId: answer.login.id,
              site: answer.login.site,
              username: answer.login.username,
              result:
                `The person saved a login for ${answer.login.site} (${answer.login.username}). Tell them in one line, then open ` +
                `the site's sign-in page and call fill_login with loginId "${answer.login.id}". You will not see the password.`,
            };
          case 'skipped':
            return { ok: false, outcome: 'skipped', result: 'The person chose not to save a login. Carry on without signing in if you can, or say what you cannot do without it.' };
          case 'logged_in':
            return { ok: true, outcome: 'logged_in', result: 'The person logged in on the page themselves. No login was saved. Element numbers from before are stale: run browser_find, then carry on.' };
          case 'expired':
            return { ok: false, outcome: 'expired', result: 'Nobody filled in the login form in time. Use ask_human to say which site you need and why, then end your turn.' };
          default:
            return { ok: false, outcome: 'cancelled', result: 'The run was stopped before a login was saved.' };
        }
      } finally {
        stop();
      }
    },
  };

  const fillLogin: LocalToolSpec = {
    name: 'fill_login',
    description:
      'Sign in with a saved login: the app types its user name and password into the sign-in form on the page your ' +
      'browser is on now, and presses Enter. Only on the login\'s own site -- on any other page it refuses. You never ' +
      'see the password. The first time you use a login the person is asked. Open the sign-in page with browser_navigate first.',
    readOnly: false,
    kind: 'login',
    parameters: {
      type: 'object',
      properties: {
        loginId: { type: 'string', description: 'From list_logins or request_login.' },
        submit: { type: 'boolean', description: 'Press Enter after filling. Default true.' },
      },
      required: ['loginId'],
    },
    targetFor: (args) => `login:${loginIdOf(args)}`,
    intentionFor: (args) => {
      const l = ctx.logins.describe(loginIdOf(args));
      return l ? `Log in to ${l.site} as ${l.username}` : 'Log in with a saved login';
    },
    detailFor: (args) => {
      const l = ctx.logins.describe(loginIdOf(args));
      if (!l) throw new Error('No saved login has that loginId. Call list_logins.');
      return `Site: ${l.site}\nUser name: ${l.username}\nThe app types the password. The agent never sees it.`;
    },
    handler: async (args) => {
      const id = loginIdOf(args);
      const submit = (args as { submit?: unknown } | null)?.submit !== false;
      const run = ctx.run();
      const login = ctx.logins.usable(id, run);
      if (!login) return { ok: false, error: 'No saved login with that loginId is yours to use. Call list_logins.' };
      /* The gate decided already; this is the lock behind it, for an engine that did not ask. */
      if (run.unattended && !login.allowUnattended) {
        return { ok: false, error: 'A run with nobody watching signs in only with a login the person marked "Allow in scheduled runs".' };
      }
      const password = await ctx.logins.secret(id);
      if (!password) return { ok: false, error: `The password saved for ${login.site} cannot be read. Ask the person to type it again in Settings › Passwords & keys.` };
      const answer = await ctx.hub.fill(ctx.botId, {
        site: login.site,
        includeSubdomains: login.includeSubdomains,
        username: login.username,
        password,
        submit,
      });
      if (!answer) {
        return { ok: false, error: `Your browser is not open. Open ${login.site}'s sign-in page with browser_navigate, then call fill_login again.` };
      }
      if (answer.ok) ctx.logins.touch(id);
      /* Masked by the browser; redacted again here, in case. */
      const text = redact(answer.text).split(password).join('[redacted]');
      return answer.ok ? { ok: true, site: login.site, username: login.username, result: text } : { ok: false, error: text };
    },
  };

  return [listLogins, requestLogin, fillLogin];
}
