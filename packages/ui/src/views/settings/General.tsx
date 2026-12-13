import { useRef, useState } from 'react';
import { HISTORY_RETENTION_CHOICES } from '@harness/core';
import { applySkin, applyTheme, useActions, useAppState, useAppearance, type ThemeChoice } from '../../state/app.js';
import { SkinPicker } from '../../skins/SkinPicker.js';
import { skinById } from '../../skins/registry.js';
import { LobstackSignIn } from '../../components/LobstackSignIn.js';
import { BillToSuggestions } from '../../components/BillTo.js';
import type { SelectOption } from '../../components/Select.js';
import { imageToLogo } from '../../lib/avatarImage.js';
import { saveBytesAs } from '../../lib/attachmentUrl.js';
import { Group, Pill, PillSelect, Row, Saved, SectionHead, SwitchRow, useSaveOnBlur } from './ui.js';
import { useComputerStatus, platformName } from './computerStatus.js';
import { appNotifier, useNotifyPrefs, writePrefs } from '../../lib/notify.js';
import { isDesktopShell } from '../../lib/platform.js';

/*
 * Settings › General: who you are logged in as, this workspace, how the app
 * looks, conversations, and the early features (what was Labs).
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
      {/* First (UX sweep A-34): it changes how every other screen looks, and it
          sat under Appearance, below the fold. */}
      <Group label="Mode">
        <AdvancedRow />
      </Group>
      <Group label="Account">
        <LobstackSignIn variant="row" />
      </Group>
      <WorkspaceGroup />
      <AppearanceGroup />
      <NotificationsGroup />
      <ConversationsGroup />
      <EarlyFeaturesGroup />
    </>
  );
}

function WorkspaceGroup(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const workspace = state.workspace;
  /*
   * A workspace has to have a name. There is no Save button -- a field saves
   * when you leave it -- so a cleared name is put back rather than written.
   */
  const name = useSaveOnBlur(workspace?.name ?? '', (next) => actions.updateWorkspace({ name: next.trim() }));
  const billTo = useSaveOnBlur(workspace?.billTo ?? '', (next) =>
    actions.updateWorkspace({ billTo: next.trim() ? next : null }),
  );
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
      <Row
        name="Bill to"
        hint={billTo.state === 'idle' ? 'Who your agents’ work is billed to' : <Saved state={billTo.state} />}
        control={
          <>
            <input
              className="field sx-field"
              aria-label="Bill to"
              list="clients-workspace"
              placeholder="No client"
              value={billTo.draft}
              maxLength={60}
              onChange={(e) => billTo.setDraft(e.target.value)}
              onBlur={() => billTo.commit()}
              onKeyDown={enter}
            />
            <BillToSuggestions id="clients-workspace" />
          </>
        }
      />
      <LogoRow />
    </Group>
  );
}

/**
 * The letterhead. One image, set at the top of every document an agent
 * exports: the first page's header in Word, above the title in a PDF.
 */
function LogoRow(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const logo = state.workspace?.logo ?? null;

  async function pick(file: File | undefined): Promise<void> {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      await actions.updateWorkspace({ logo: await imageToLogo(file) });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }

  return (
    <Row
      name="Logo"
      hint={error ? <span className="err">{error}</span> : 'On top of every document your agents export'}
      lead={
        <span className={`sx-logo${logo ? '' : ' is-empty'}`}>
          {logo ? <img src={logo} alt="Workspace logo" /> : null}
        </span>
      }
      control={
        <>
          <Pill busy={busy} onClick={() => input.current?.click()}>
            {logo ? 'Replace' : 'Upload'}
          </Pill>
          {logo ? (
            <Pill disabled={busy} onClick={() => void actions.updateWorkspace({ logo: null })}>
              Remove
            </Pill>
          ) : null}
          <input
            ref={input}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            hidden
            onChange={(e) => void pick(e.target.files?.[0])}
          />
        </>
      }
    />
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
      hint="The terminal, repositories and each tool call by name"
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
      <Row name="Skin" hint={skinById(skin).description} control={<SkinPicker value={skin} onChange={applySkin} />} />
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

/**
 * How long conversations are kept, and a way to take them all with you.
 * Whatever it says, what a conversation cost and the files it made stay in
 * Spend and Library.
 */
function ConversationsGroup(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const days = state.workspace?.historyRetentionDays ?? null;
  const [exporting, setExporting] = useState<'markdown' | 'json' | null>(null);
  const routeOn = state.workspace?.routeWithModel === true;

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
      {/* The router (E6): rules decide; this lets the light model read the
          messages the rules are unsure of. A model call each, so off unless on. */}
      {state.simple ? null : (
        <SwitchRow
          name="Let Nex route messages"
          hint="For messages the rules are unsure of, and to suggest taste; not counted in Spend"
          checked={routeOn}
          onChange={(on) => void actions.updateWorkspace({ routeWithModel: on })}
        />
      )}
    </Group>
  );
}

/**
 * What was Labs: each early feature is one switch. Desktop control's apps,
 * its stop button and its record are under Computer, beside the computer
 * they act on.
 */
export function EarlyFeaturesGroup(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const status = useComputerStatus();
  const ws = state.workspace;
  const desktop = ws?.labsDesktop === true;
  const payments = ws?.labsPayments === true;
  const learning = ws?.labsLearning !== false;
  const unsupported = status !== null && !status.supported;

  return (
    <Group
      id="early"
      label="Early features"
      note="Money, deleting and new recipients always ask, whatever is on here."
    >
      <SwitchRow
        name="Desktop control"
        hint={
          unsupported
            ? `Built for macOS and Windows; not available on ${platformName(status) || 'this computer'}`
            : 'Agents use the apps you list under Computer, asking at every step'
        }
        checked={desktop}
        disabled={status ? !status.supported : true}
        onChange={(on) => void actions.updateWorkspace({ labsDesktop: on })}
      />
      {/* One switch for the three stored flags (measuring, suggestions,
          earned autonomy); each agent can still opt out of the last two. */}
      <SwitchRow
        name="Agents that learn"
        hint="Scorecards, suggested notes, and fewer asks once trusted"
        checked={learning}
        onChange={(on) =>
          void actions.updateWorkspace({
            labsLearning: on,
            labsLearningImprovements: on,
            labsLearningAutonomy: on,
          })
        }
      />
      <SwitchRow
        name="Agent payments"
        hint="A test-money wallet per agent on Monad testnet; applies to new conversations"
        checked={payments}
        onChange={(on) => void actions.updateWorkspace({ labsPayments: on })}
      />
    </Group>
  );
}
