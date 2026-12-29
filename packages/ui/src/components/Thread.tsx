import { useEffect, useRef, useState } from 'react';
import type { Approval, Run } from '@harness/core';
import { useActions, useAppState, useSimple, useSkillHint } from '../state/app.js';
import { botById, channelById } from '../state/store.js';
import { RepoPanel, repoChipLabel } from './RepoPanel.js';
import { ChangesPanel, changesSummary, useThreadChanges } from './ChangesPanel.js';
import { ApprovalTrail } from './ApprovalTrail.js';
import { Composer } from './Composer.js';
import { MessageRow } from './MessageRow.js';
import { RunCard } from './RunCard.js';
import { ChannelTeamBar } from './ChannelTeam.js';
import { BotSigil } from './Sigil.js';
import { BotIntro, BotStarters } from './Readiness.js';
import { useEarlier } from '../lib/earlier.js';
import { ChatIntro } from './ChatIntro.js';
import { useIntro } from '../lib/chatIntro.js';
import { Bookmark, Bot, Branch, Folder, Spark } from './Icon.js';
import { SkeletonThread } from './Skeleton.js';
import { TopBarActions } from './TopBar.js';
import { OverflowMenu, type MenuItem } from './Menu.js';
import { Tooltip } from './Tooltip.js';
import { ConversationsButton } from './Conversations.js';
import { SecureFormCards } from './SecureForm.js';
import { SecureRequestCards } from './CredentialForms.js';
import { BottomFollow } from '../lib/followBottom.js';
import './thread.css';

/**
 * The conversation's "More" menu (UX sweep A-28, A-27): Save as skill, Save
 * as schedule, and the agent's details, behind one ⋯ instead of two chips
 * that pushed the agent's and the conversation's names off the bar ("Rep…",
 * "Bump Fas…"). A routine and a skill still answer different questions --
 * "run this again on a clock" against "remember how to do this" -- so each
 * keeps its own named item rather than one generic "Save".
 *
 * Choosing a save opens the same inline name field the chips did.
 */
function ThreadMore({
  threadId,
  title,
  botId,
  simple,
}: {
  threadId: string;
  title: string;
  botId: string | null;
  simple: boolean;
}): JSX.Element | null {
  const actions = useActions();
  const [saving, setSaving] = useState<'skill' | 'routine' | null>(null);
  const [name, setName] = useState(title);

  if (saving) {
    const save = (): void => {
      const n = name.trim();
      if (!n) return;
      void (saving === 'skill' ? actions.saveSkillFromThread(threadId, n) : actions.saveRoutineFromThread(threadId, n));
      setSaving(null);
    };
    return (
      <div className="save-routine">
        <input
          className="field"
          value={name}
          autoFocus
          aria-label={saving === 'skill' ? 'Skill name' : 'Schedule name'}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setSaving(null);
            if (e.key === 'Enter') save();
          }}
        />
        <button type="button" className="btn btn--primary" disabled={!name.trim()} onClick={save}>
          Save
        </button>
        <button type="button" className="btn btn--quiet" onClick={() => setSaving(null)}>
          Cancel
        </button>
      </div>
    );
  }

  const items: MenuItem[] = [];
  if (botId) items.push({ label: 'Agent details', glyph: <Bot />, onSelect: () => actions.setDrawer({ kind: 'bot', botId }) });
  /* Advanced only (A-33). Simple keeps one way to make a schedule, the
     Automations page, and skills come from the agent's suggestions. */
  if (!simple) {
    items.push({
      label: 'Save as skill',
      glyph: <Spark />,
      onSelect: () => {
        setName(title);
        setSaving('skill');
      },
    });
    items.push({
      label: 'Save as schedule',
      glyph: <Bookmark />,
      onSelect: () => {
        setName(title);
        setSaving('routine');
      },
    });
  }
  if (items.length === 0) return null;
  /* One rule for the bar's icons (A-29): an aria-label and the same tooltip. */
  return (
    <Tooltip tip="More" side="bottom">
      <span className="thread-head__more">
        <OverflowMenu label="More for this conversation" items={items} triggerClassName="topbar__icon" />
      </span>
    </Tooltip>
  );
}

/**
 * The offer to keep what this thread worked out.
 *
 * Drawn at the foot of the thread rather than as a toast, because a toast
 * that expires is a bad place to ask a question whose answer is "yes, and now
 * I have to name it". This waits, and it is the last thing in the list, so it
 * never moves the reply anyone is still reading.
 *
 * It asks only once per thread: `shouldSuggestSkill` in core holds the whole
 * rule, including the two vetoes that matter — already saved, and already
 * declined. Declining is recorded on the thread rather than in this component,
 * so it survives a restart. Nothing is lost by saying no: "Save as skill" is
 * still in the More menu (⋯) on the bar, which is also why there is no "are you sure".
 */
function SkillHint({ threadId, title }: { threadId: string; title: string }): JSX.Element {
  const actions = useActions();
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState(title);

  if (!naming) {
    return (
      <div className="skill-hint">
        <span className="skill-hint__mark" aria-hidden="true">
          <Spark />
        </span>
        <div className="skill-hint__say">
          <p className="skill-hint__lede">Keep how this was done?</p>
          <p className="skill-hint__blurb">
            Lobstack can save the steps from this thread as a skill, and read them the next
            time work like it comes up.
          </p>
        </div>
        <div className="skill-hint__acts">
          <button type="button" className="btn btn--primary" onClick={() => setNaming(true)}>
            Save as skill
          </button>
          <button
            type="button"
            className="btn btn--quiet"
            onClick={() => void actions.dismissSkillHint(threadId)}
          >
            Not Now
          </button>
        </div>
      </div>
    );
  }

  const save = (): void => {
    if (!name.trim()) return;
    void actions.saveSkillFromThread(threadId, name.trim());
    setNaming(false);
  };

  return (
    <div className="skill-hint is-naming">
      <span className="skill-hint__mark" aria-hidden="true">
        <Spark />
      </span>
      <div className="skill-hint__say">
        <label className="skill-hint__lede" htmlFor="skill-hint-name">
          What should this skill be called?
        </label>
        <input
          id="skill-hint-name"
          className="field"
          value={name}
          autoFocus
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setNaming(false);
            if (e.key === 'Enter') save();
          }}
        />
      </div>
      <div className="skill-hint__acts">
        <button type="button" className="btn btn--primary" disabled={!name.trim()} onClick={save}>
          Save
        </button>
        <button type="button" className="btn btn--quiet" onClick={() => setNaming(false)}>
          Cancel
        </button>
      </div>
    </div>
  );
}

/*
 * A fixed id, not useId(). There is exactly one thread header on screen at a
 * time, and the chip and the panel are in the same component -- so a stable
 * constant reads better than threading a generated id between them.
 */
const REPO_PANEL_ID = 'thread-repo-panel';

export function ThreadView(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [repoOpen, setRepoOpen] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const thread = state.thread;
  // Before the early return below: this is a hook, and a thread that is still
  // opening must not change how many of them run.
  const offerSkill = useSkillHint();
  const simple = useSimple();
  // The first agent's introduction, when this is the conversation it lives in (lib/chatIntro.ts).
  const intro = useIntro(thread ? { id: thread.id, botId: thread.botId } : null);
  const branch = useThreadChanges(thread?.id ?? null, thread !== null);
  const [changesOpen, setChangesOpen] = useState(false);
  useEffect(() => setChangesOpen(false), [thread?.id]);

  /*
   * UX 3: follow the bottom only while the reader is there (lib/followBottom.ts).
   * A new message used to jump the list to the bottom whoever wrote it and
   * wherever the reader was; now only the person's own message does, and a
   * reply arriving while they read further up raises a pill instead.
   */
  const follow = useRef<BottomFollow | null>(null);
  const [unseen, setUnseen] = useState(false);
  const seen = useRef<{ thread: string | null; last: string | undefined }>({ thread: null, last: undefined });
  useEffect(() => {
    const ids = state.messageIds;
    const was = seen.current;
    seen.current = { thread: thread?.id ?? null, last: ids.at(-1) };
    const f = follow.current;
    if (!f || was.thread !== (thread?.id ?? null) || ids.length === 0 || ids.at(-1) === was.last) return;
    // A message asked for by a search or a link wins over "newest at the bottom".
    if (state.focusMessageId) return;
    const newest = actions.store.getMessage(ids[ids.length - 1]!);
    if (newest?.authorKind === 'human') f.pin();
    else f.arrived();
  }, [state.messageIds, thread?.id, state.focusMessageId, actions]);

  const older = useEarlier(scroller, state.messageIds[0], () => {
    follow.current?.release();
    return actions.loadEarlier();
  });

  /* Bring the asked-for message into view once it is on the page, mark it for
     a moment so the eye finds it, then let go of the request. */
  useEffect(() => {
    const id = state.focusMessageId;
    if (!id) return undefined;
    const el = list.current?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(id)}"]`);
    if (!el) return undefined;
    follow.current?.release();
    el.scrollIntoView({ block: 'center' });
    el.classList.add('is-focus');
    actions.store.set({ focusMessageId: null });
    const t = window.setTimeout(() => el.classList.remove('is-focus'), 2400);
    return () => window.clearTimeout(t);
  }, [state.focusMessageId, state.messageIds.length, actions]);

  /* The panel belongs to the thread it was opened from. Leaving it open across
     a switch would show the next bot's binding under the previous bot's name
     for exactly as long as it takes to read it. */
  useEffect(() => {
    setRepoOpen(false);
  }, [thread?.id]);

  /*
   * One listener for every "Copy" button in the thread, rather than one per
   * code block.
   *
   * Delegated at the list rather than attached in `renderMarkdown`'s output,
   * because that output is inert HTML set via `dangerouslySetInnerHTML` --
   * it can carry a `data-copy` attribute but never an event handler. The
   * button carries no text of its own to copy; it reads its sibling
   * `<code>`'s `textContent`, which is what the browser decoded the escaped
   * markup back down to, not a second copy of untrusted content stashed
   * anywhere a script could read it first.
   */
  useEffect(() => {
    const box = list.current;
    if (!box) return undefined;
    const onClick = (e: MouseEvent): void => {
      const target = e.target;
      if (!(target instanceof Element)) return;
      const button = target.closest<HTMLButtonElement>('[data-copy]');
      if (!button || !box.contains(button)) return;
      const code = button.closest('.code-block')?.querySelector('code');
      const text = code?.textContent ?? '';
      void navigator.clipboard.writeText(text).then(
        () => {
          const prev = button.textContent;
          button.textContent = 'Copied';
          button.classList.add('is-copied');
          window.setTimeout(() => {
            button.textContent = prev;
            button.classList.remove('is-copied');
          }, 1400);
        },
        () => {
          button.textContent = 'Could not copy';
          window.setTimeout(() => {
            button.textContent = 'Copy';
          }, 1400);
        },
      );
    };
    box.addEventListener('click', onClick);
    return () => box.removeEventListener('click', onClick);
  }, [thread?.id]);

  /*
   * Follow the bottom while anything is still growing.
   *
   * Counting messages is not enough: a run's trace and its approval card land
   * under a reply that has already arrived, and a card that renders below the
   * fold is one nobody answers. Watching the list's height catches every one of
   * those without knowing what caused it -- but only while the reader is
   * pinned to the bottom, so scrolling back to re-read is never yanked away.
   */
  useEffect(() => {
    const box = scroller.current;
    const inner = list.current;
    if (!box || !inner) return undefined;
    const f = new BottomFollow(box, setUnseen);
    follow.current = f;
    setUnseen(false);
    // A thread opens at its newest line.
    f.pin();
    const onScroll = (): void => f.scrolled();
    box.addEventListener('scroll', onScroll, { passive: true });
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => f.resized());
    ro?.observe(inner);
    ro?.observe(box);
    // A reply growing while the reader is further up: the pill says so.
    const off = actions.listen('message.delta', (p) => {
      if (p.threadId === thread?.id) f.arrived();
    });
    return () => {
      ro?.disconnect();
      box.removeEventListener('scroll', onScroll);
      off();
      if (follow.current === f) follow.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thread?.id]);

  if (!thread) {
    if (state.threadLoading) return <SkeletonThread />;
    return (
      <div className="centre__empty">
        <p>Pick an agent to start a conversation.</p>
      </div>
    );
  }

  const channel = channelById(state, thread.channelId);
  /*
   * WHOSE NAME BELONGS AT THE TOP OF A CHANNEL THREAD.
   *
   * `thread.botId` is the bot a thread was OPENED for, which in a DM is the
   * whole point and in a channel is close to meaningless — a channel thread is
   * opened against whichever bot happened to be first, and any of them can
   * answer once somebody @s one. So a brand new thread in #source-leads showed
   * "Triage" in the header beside a composer reading "@ to pick a bot", which
   * is the header contradicting the field directly below it. It looked stuck,
   * and it was reported as stuck.
   *
   * A DM keeps its bot always: there is exactly one, and it is who you are
   * talking to before you have said anything. A channel thread earns the chip
   * once the thread has actually started, and until then the channel's own name
   * carries the header on its own.
   */
  const started = state.messageIds.length > 0;
  /* Nothing said yet, and not the first agent's introduction: the new-conversation greeting. */
  const fresh = !started && !state.threadLoading && !intro;
  const bot = channel && channel.kind !== 'dm' && !started
    ? undefined
    : botById(state, thread.botId);
  // The daemon titles a thread from its first exchange, so a fresh one has no
  // title at all until then. An empty <h1> reads as a broken header.
  const title = thread.title.trim();
  const boundRepo = bot?.repoId ? state.repos.find((r) => r.id === bot.repoId) : undefined;
  /*
   * The repositories arrive in the bootstrap, with the bots, so a bound bot's
   * chip names its repository from the first frame. The only gap left is a
   * window talking to an older daemon, which fetches the list at boot; the
   * chip says "Repository" until then rather than inventing a state.
   */
  const repoChip = repoChipLabel(boundRepo);
  /*
   * A team's conversation (a channel, not a DM). The bar carries the team, not the repository
   * of whichever agent the conversation happened to be opened with -- which
   * the comment above already calls close to meaningless in a channel.
   */
  const inTeam = channel?.kind === 'channel';
  const runByMessage = new Map<string, Run>();
  for (const run of state.runs) runByMessage.set(run.messageId, run);

  const approvalsForRun = (runId: string): Approval[] =>
    state.threadApprovals
      .filter((a) => a.runId === runId)
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));

  return (
    <>
      {/*
        The thread's controls, in the top bar.

        The bar that used to be here is the shared TopBar now: the bot (in a
        DM), the channel and the title are its breadcrumb, and everything you
        can do to the thread sits on its right. Same controls, same order.
      */}
      <TopBarActions>
        {/* A team's conversations are listed on its page, one click back
            along the trail (#ops); a second list in the bar was one more
            control to read in a group chat. A DM keeps it. */}
        {inTeam ? null : <ConversationsButton />}
        {/* In a channel the trail names the channel, and the team is here:
            every member with what it is doing in this channel, and what is
            waiting on you in it (agent channels, steps 7-8). It used to be a
            chip for the one agent the conversation was opened with, which in
            a team says little about who is answering. */}
        {channel && channel.kind === 'channel' ? <ChannelTeamBar channelId={channel.id} /> : null}
        {/*
          Where this bot runs commands, and whether that is working.

          It is here rather than on a screen of its own because the question
          only ever comes up while you are looking at the bot -- and because
          the state is the part that matters: a repository that failed to
          clone used to be a silent `shell`-shaped hole in what the bot could
          do, discoverable only by asking it to build something and reading a
          refusal.

          Rendered only when a bot is resolved. In a channel with several
          bots `thread.botId` is close to meaningless -- routing is by
          @mention -- so a chip claiming to be "this thread's repository"
          would be naming a binding that does not exist.
        */}
        {/* Not in simple mode: a repository is a developer's binding, and
            "Repository" on every conversation reads as something missing. */}
        {bot && !simple && !inTeam ? (
          <Tooltip
            side="bottom"
            tip={
              boundRepo
                ? `${bot.name} runs commands in ${boundRepo.name}`
                : `${bot.name} has no repository, so it is never offered a way to run commands`
            }
          >
            <button
              type="button"
              className={`thread-head__chip thread-head__chip--repo${
                repoOpen ? ' is-open' : ''
              }${repoChip.bad ? ' is-bad' : ''}`}
              aria-expanded={repoOpen}
              aria-controls={REPO_PANEL_ID}
              aria-label={`Repository: ${repoChip.text}`}
              onClick={() => setRepoOpen((v) => !v)}
            >
              {/* A folder: it is where the bot's commands run. The page glyph
                  that was here is Skills' icon, and read as a document. */}
              <Folder />
              <span className="thread-head__chip-name">{repoChip.text}</span>
            </button>
          </Tooltip>
        ) : null}
        {/*
          What the bot changed on this thread's branch, once it has changed
          anything. Absent otherwise: a chip reading "0 files" on every
          conversation would be noise on the ones that never touch code.
          Not in Simple (UX sweep A-33): "3 files +10 −4" is a developer's
          reading; the conversation itself says what the agent did.
        */}
        {!simple && changesSummary(branch.changes) ? (
          <Tooltip side="bottom" tip={`What changed on ${branch.changes!.branch}, and a pull request`}>
          <button
            type="button"
            className="thread-head__chip thread-head__chip--changes"
            onClick={() => setChangesOpen(true)}
            aria-label={`Changes: ${changesSummary(branch.changes)}`}
          >
            <Branch />
            <span className="thread-head__chip-name">
              <span className="chg-chip__files">
                {branch.changes!.files.length} file{branch.changes!.files.length === 1 ? '' : 's'}{' '}
              </span>
              <span className="chg-add">+{branch.changes!.additions}</span>{' '}
              <span className="chg-del">{'\u2212'}{branch.changes!.deletions}</span>
            </span>
          </button>
          </Tooltip>
        ) : null}
        {/* Keyed: the name field seeds from the thread's title, and a title
            that arrives later (or a switch to another thread) must reseed it. */}
        <ThreadMore key={`${thread.id}:${title}`} threadId={thread.id} title={title} botId={bot?.id ?? null} simple={simple} />
      </TopBarActions>

      {/*
        * The wrapper is always here when there is a bot; only its contents are
        * conditional. `aria-controls` on the chip above has to name a node
        * that exists, and pointing it at one that is not in the document is
        * the usual way this pattern is got wrong -- nothing looks different,
        * a screen reader simply stops being able to follow the relationship.
        */}
      {bot ? (
        <div className="thread-repo" id={REPO_PANEL_ID} hidden={!repoOpen}>
          {repoOpen ? <RepoPanel botId={bot.id} onClose={() => setRepoOpen(false)} /> : null}
        </div>
      ) : null}

      {changesOpen && branch.changes ? (
        <ChangesPanel
          threadId={thread.id}
          threadTitle={title}
          changes={branch.changes}
          onChanged={branch.set}
          onClose={() => setChangesOpen(false)}
        />
      ) : null}

      <div className={`thread-pane${fresh ? ' thread-pane--new' : ''}`}>
      <div className="thread-scroll" ref={scroller}>
        <div className="thread-list" ref={list}>
          {/* The intro is drawn here and stored nowhere the model reads: it is
              not one of `state.messageIds`, and never a message row. */}
          {state.earlier > 0 ? (
            <button type="button" className="linkish thread-older" aria-busy={older.busy} disabled={older.busy} onClick={older.show}>
              {older.busy ? 'Reading…' : 'Show Earlier Messages'}
            </button>
          ) : intro && bot ? <ChatIntro record={intro} bot={bot} /> : fresh ? <BotIntro bot={bot} /> : null}
          {state.messageIds.map((id) => {
            /* A teammate's part of an answer is shown folded under that answer (TeamParts), not in the flow. */
            if (actions.store.getMessage(id)?.partOf) return null;
            const run = runByMessage.get(id);
            return (
              <div className="thread-block" key={id}>
                <MessageRow id={id} />
                {/* The reply, then what it asks of you, then its receipt (the conversation design, 2026-12-15). */}
                {run ? <SecureFormCards runId={run.id} toolCalls={state.runDetails[run.id]?.toolCalls ?? []} /> : null}
                {run ? <SecureRequestCards runId={run.id} toolCalls={state.runDetails[run.id]?.toolCalls ?? []} /> : null}
                {run ? <ApprovalTrail approvals={approvalsForRun(run.id)} /> : null}
                {run ? <RunCard run={run} quiet /> : null}
              </div>
            );
          })}
          {offerSkill ? (
            <SkillHint key={`${thread.id}:hint`} threadId={thread.id} title={title} />
          ) : null}
        </div>
        {unseen ? (
          <div className="thread-newpill">
            <button
              type="button"
              className="thread-newpill__btn"
              onClick={() => follow.current?.pin()}
              aria-label="Jump to the new reply"
            >
              New reply <span aria-hidden="true">↓</span>
            </button>
          </div>
        ) : null}
      </div>

      {/* A new conversation: the box sits under the greeting, with things to ask under it (Readiness.tsx). */}
      <Composer fresh={fresh} below={fresh && bot ? <BotStarters bot={bot} /> : null} />
      </div>
    </>
  );
}
