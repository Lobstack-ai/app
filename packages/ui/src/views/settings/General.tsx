import { useEffect, useState } from 'react';
import { ASTAC_RUNS_CHOICES, ASTAC_RUNS_DEFAULT, HISTORY_RETENTION_CHOICES, type PastRunsView } from '@harness/core';
import { applySkin, applyTheme, useActions, useAppState, useAppearance, type ThemeChoice } from '../../state/app.js';
import { SkinPicker } from '../../skins/SkinPicker.js';
import { OFFERED_SKINS, skinById } from '../../skins/registry.js';
import { LobstackSignIn } from '../../components/LobstackSignIn.js';
import type { SelectOption } from '../../components/Select.js';
import { formatBytes } from '../../lib/format.js';
import { saveBytesAs } from '../../lib/attachmentUrl.js';
import { Group, Pill, PillSelect, Row, Saved, SectionHead, SwitchRow, useSaveOnBlur } from './ui.js';
import { appNotifier, useNotifyPrefs, writePrefs } from '../../lib/notify.js';
import { isDesktopShell } from '../../lib/platform.js';

/*
 * Settings › General: who you are logged in as (the only place the account
 * row is), this workspace's name, how the app looks, notifications and how
 * long conversations are kept. Bill to, the logo and the early features moved
 * to Advanced (app sweep, 2026-12-13); "Let Nex route messages" is gone, and
 * the stored switch it set keeps whatever value it had.
 */

const THEMES: SelectOption<ThemeChoice>[] = [
  { value: 'system', label: 'Match system' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

export function GeneralSection(): JSX.Element {
  return (
    <>
      <SectionHead title="General" />
      <Group id="account" label="Account">
        <LobstackSignIn variant="row" />
      </Group>
      <WorkspaceGroup />
      <AppearanceGroup />
      <NotificationsGroup />
      <ConversationsGroup />
      {/* Last on the first screen of Settings, so "turn on Show advanced" is
          easy to find, and above the fold at a laptop's height. */}
      <Group label="Mode" note="Advanced settings are under Advanced, whichever this is.">
        <AdvancedRow />
      </Group>
    </>
  );
}

export function WorkspaceGroup(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const workspace = state.workspace;
  /*
   * A workspace has to have a name. There is no Save button -- a field saves
   * when you leave it -- so a cleared name is put back rather than written.
   */
  const name = useSaveOnBlur(workspace?.name ?? '', (next) => actions.updateWorkspace({ name: next.trim() }));
  const enter = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
  };

  return (
    <Group label="Workspace">
      <Row
        name="Name"
        hint={<Saved state={name.state} />}
        control={
          <input
            className="field sx-field"
            aria-label="Workspace name"
            value={name.draft}
            onChange={(e) => name.setDraft(e.target.value)}
            onBlur={() => {
              if (!name.draft.trim()) {
                name.setDraft(workspace?.name ?? '');
                return;
              }
              name.commit();
            }}
            onKeyDown={enter}
          />
        }
      />
    </Group>
  );
}

/**
 * Show advanced: simple mode's off switch, and its on switch (lib/uiMode.ts).
 * In General because it changes how every other screen looks, and a person
 * told "turn on Show advanced" should find it on the first screen of Settings.
 */
export function AdvancedRow(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const advanced = !state.simple;
  return (
    <SwitchRow
      name="Show advanced"
      hint="The terminal, repositories, each tool call by name, and an agent’s finer settings"
      checked={advanced}
      onChange={(on) => actions.setSimple(!on)}
    />
  );
}

function AppearanceGroup(): JSX.Element {
  const { theme, skin } = useAppearance();
  // A dark-only skin paints dark whatever the choice says, so the choice is
  // kept but shown as set aside until a two-theme skin is picked again.
  const darkOnly = skinById(skin).modes === 'dark';
  return (
    <Group label="Appearance">
      <Row
        name="Theme"
        hint={darkOnly ? `${skinById(skin).name} is dark only` : 'Kept on this device'}
        control={
          <PillSelect<ThemeChoice>
            value={darkOnly ? 'dark' : theme}
            options={THEMES}
            ariaLabel="Theme"
            disabled={darkOnly}
            onChange={(t) => applyTheme(t)}
          />
        }
      />
      {/* One skin offered is no choice: no row (Cyber Deck is hidden, 2026-12-13). */}
      {OFFERED_SKINS.length > 1 ? (
        <Row name="Skin" hint={skinById(skin).description} control={<SkinPicker value={skin} onChange={applySkin} />} />
      ) : null}
    </Group>
  );
}

/**
 * Notifications (UX 19, lib/notify.ts): a system notification when an agent
 * needs you or finishes while you are elsewhere, and the waiting count on the
 * app icon. Each agent can be switched off in its own details. Kept on this
 * device. Turning it on is one of the two moments the OS is asked.
 */
export function NotificationsGroup(): JSX.Element {
  const prefs = useNotifyPrefs();
  const shell = isDesktopShell();
  const [refused, setRefused] = useState(false);
  return (
    <Group
      id="notifications"
      label="Notifications"
      note={shell ? 'Only while you are in another app or another conversation. Each agent can be turned off in its details.' : 'In the desktop app. Each agent can be turned off in its details.'}
    >
      <SwitchRow
        name="Notify me"
        hint={refused ? 'Your computer said no. Turn them on for Lobstack in its notification settings.' : 'When an agent needs you, or has finished'}
        checked={prefs.on}
        onChange={(on) => {
          if (!on) {
            writePrefs({ on: false });
            return;
          }
          setRefused(false);
          const notifier = appNotifier();
          if (!notifier) {
            writePrefs({ on: true });
            return;
          }
          void notifier.enable().then((yes) => {
            if (shell && !yes) setRefused(true);
          });
        }}
      />
      <SwitchRow
        name="Soft sound"
        hint="A quiet chime with each one"
        checked={prefs.sound}
        disabled={!prefs.on}
        onChange={(sound) => writePrefs({ sound })}
      />
      <SwitchRow
        name="Count on the app icon"
        hint="How many things are waiting on you, on the dock or taskbar"
        checked={prefs.badge}
        onChange={(badge) => writePrefs({ badge })}
      />
    </Group>
  );
}

const RETENTION_OPTIONS: SelectOption<string>[] = HISTORY_RETENTION_CHOICES.map((d) => ({
  value: d === null ? 'forever' : String(d),
  label: d === null ? 'Forever' : d === 365 ? 'For a year' : `For ${d} days`,
}));

const RUNS_OPTIONS: SelectOption<string>[] = ASTAC_RUNS_CHOICES.map((d) => ({
  value: d === null ? 'forever' : String(d),
  label: d === null ? 'Until I clear them' : d === 0 ? 'Not at all' : d === 365 ? 'For a year' : `For ${d} days`,
}));

/**
 * Runs of agents that are programs, kept so a new version can be tried on
 * them (runtime astac/pastRuns.ts). They hold what the agent read, so how long
 * is the person's to say, and they can all go now.
 */
function PastRunsRows(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const days = state.workspace?.astacRunsDays === undefined ? ASTAC_RUNS_DEFAULT : state.workspace.astacRunsDays;
  const words = state.workspace?.historyRetentionDays ?? null;
  const [view, setView] = useState<PastRunsView | null>(null);
  const [sure, setSure] = useState(false);

  useEffect(() => {
    let live = true;
    void actions.ask('pastRuns.list', {}).then((v) => live && v && setView(v));
    return () => {
      live = false;
    };
  }, [actions, days, words]);

  const shorter = words !== null && days !== 0 && (days === null || days > words);
  return (
    <>
      <Row
        name="Keep past runs"
        hint={`To try new versions of an agent on. They hold what it read, and stay on this computer${shorter ? `. Yours go after ${words === 365 ? 'a year' : `${words} days`}, as conversations do` : ''}`}
        control={
          <PillSelect<string>
            value={days === null ? 'forever' : String(days)}
            options={RUNS_OPTIONS}
            ariaLabel="Keep past runs"
            onChange={(v) => void actions.updateWorkspace({ astacRunsDays: v === 'forever' ? null : Number(v) })}
          />
        }
      />
      {view && view.kept > 0 ? (
        <Row
          name={`${view.kept} ${view.kept === 1 ? 'run' : 'runs'} kept`}
          hint={sure ? 'Clear them? This can’t be undone. Receipts stay' : formatBytes(view.bytes)}
          control={
            sure ? (
              <>
                <Pill onClick={() => setSure(false)}>Keep them</Pill>
                <Pill
                  onClick={() =>
                    void actions.ask('pastRuns.clear', {}).then((v) => {
                      if (!v) return;
                      setSure(false);
                      setView(v);
                    })
                  }
                >
                  Clear
                </Pill>
              </>
            ) : (
              <Pill onClick={() => setSure(true)}>Clear now</Pill>
            )
          }
        />
      ) : null}
    </>
  );
}

/**
 * How long conversations are kept, and a way to take them all with you.
 * Whatever it says, what a conversation cost and the files it made stay in
 * Spend and Library.
 */
export function ConversationsGroup(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const days = state.workspace?.historyRetentionDays ?? null;
  const [exporting, setExporting] = useState<'markdown' | 'json' | null>(null);

  async function exportAll(format: 'markdown' | 'json'): Promise<void> {
    setExporting(format);
    try {
      const got = await actions.ask('history.export', { format });
      if (got) await saveBytesAs(got.name, new TextEncoder().encode(got.content), got.mediaType);
    } finally {
      setExporting(null);
    }
  }

  return (
    <Group label="Conversations">
      <Row
        name="Keep conversations"
        hint="Words clear after this long idle; cost and files stay"
        control={
          <PillSelect<string>
            value={days === null ? 'forever' : String(days)}
            options={RETENTION_OPTIONS}
            ariaLabel="Keep conversations"
            onChange={(v) => void actions.updateWorkspace({ historyRetentionDays: v === 'forever' ? null : Number(v) })}
          />
        }
      />
      <PastRunsRows />
      <Row
        name="Export all conversations"
        hint="Markdown to read, JSON for another tool"
        control={
          <>
            {(['markdown', 'json'] as const).map((format) => (
              <Pill
                key={format}
                busy={exporting === format}
                disabled={exporting !== null}
                onClick={() => void exportAll(format)}
              >
                {format === 'markdown' ? 'Markdown' : 'JSON'}
              </Pill>
            ))}
          </>
        }
      />
    </Group>
  );
}

