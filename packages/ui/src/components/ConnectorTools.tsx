import { useState } from 'react';
import { APPROVAL_RULE_DECISION_LABELS, matchApprovalRule, type Bot, type Connector, type ConnectorCatalogEntry } from '@harness/core';
import { useActions } from '../state/app.js';
import { toolLabel } from '../lib/connector.js';
import { rememberLiveTools, toolsForConnector } from '../lib/ruleServers.js';
import { toolCounts, toolSetting, withToolSetting, type ToolSetting } from '../lib/toolSettings.js';
import { ChevronDown, ChevronRight, Refresh, Spinner } from './Icon.js';
import './approvalRules.css';

/**
 * One connector's tools on one agent, each with Allow, Ask or Off.
 *
 * Off takes the tool out of what the agent is given at all (`toolsOff`); Allow
 * and Ask are approval rules, and show up in the Rules list above as such. A
 * tool with nothing picked follows the rules and the preset.
 *
 * The list is the connector's own answer when it has been checked from this
 * window, and the catalogue's examples until then -- labelled as such, the
 * same distinction the connector's own page makes.
 */

const SETTINGS: Array<{ value: Exclude<ToolSetting, null>; label: string }> = [
  { value: 'allow', label: 'Allow' },
  { value: 'ask', label: 'Ask' },
  { value: 'off', label: 'Off' },
];

type Perms = Pick<Bot, 'approvalRules' | 'toolsOff'>;

export function ConnectorTools({
  connector,
  entry,
  draft,
  onChange,
  defaultOpen = false,
}: {
  connector: Connector;
  entry: ConnectorCatalogEntry | undefined;
  draft: Perms;
  onChange: (next: Required<Perms>) => void;
  defaultOpen?: boolean;
}): JSX.Element {
  const actions = useActions();
  const [open, setOpen] = useState(defaultOpen);
  const [checking, setChecking] = useState(false);
  const server = connector.kind;
  const { tools, isLive } = toolsForConnector(connector, entry, draft);
  const counts = toolCounts(draft, server, tools);
  const name = entry?.label ?? connector.label;

  const summary = [
    `${tools.length} ${tools.length === 1 ? 'tool' : 'tools'}`,
    counts.allow ? `${counts.allow} allowed` : null,
    counts.ask ? `${counts.ask} ask` : null,
    counts.off ? `${counts.off} off` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const check = async (): Promise<void> => {
    setChecking(true);
    const r = await actions.testConnector(connector.id, { deep: true });
    setChecking(false);
    if (r?.tools) rememberLiveTools(connector.id, r.tools);
  };

  return (
    <div className="conntools">
      <div className="conntools__head">
        <button
          type="button"
          className="btn btn--sm btn--quiet"
          aria-expanded={open}
          aria-label={`${open ? 'Hide' : 'Show'} ${name} tools`}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />} Tools
        </button>
        <span>{summary}</span>
      </div>
      {open ? (
        <>
          {tools.length === 0 ? (
            <p className="hint">No tools known yet. Check it to see what it offers.</p>
          ) : (
            <ul className="conntools__list" aria-label={`${name} tools`}>
              {tools.map((tool) => (
                <ToolRow
                  key={tool}
                  tool={tool}
                  setting={toolSetting(draft, server, tool)}
                  byRule={ruleNote(draft, server, tool)}
                  onSet={(s) => onChange(withToolSetting(draft, server, tool, s))}
                />
              ))}
            </ul>
          )}
          <p className="hint">
            {isLive ? 'What it reported just now.' : 'Typical examples until it is checked.'} Nothing picked: the rules
            above and the preset decide. Off means this agent is not given the tool at all.
          </p>
          <div className="row-gap">
            <button type="button" className="btn btn--sm" disabled={checking} onClick={() => void check()}>
              {checking ? <Spinner size={12} /> : <Refresh size={12} />} {isLive ? 'Check again' : 'Check its tools'}
            </button>
          </div>
        </>
      ) : null}
    </div>
  );
}

/**
 * With nothing picked, which rule in the list a call to this tool would meet
 * first, said as "Rule 3: Allow" -- so a tool covered by "list_*" does not
 * look undecided. Read for a call that changes something; a rule with a
 * condition the call might not meet is left to the list to explain.
 */
export function ruleNote(draft: Perms, server: string, tool: string): string | null {
  const rules = draft.approvalRules ?? [];
  const hit = matchApprovalRule(
    rules.filter((r) => !r.when?.path && !r.when?.channel),
    { requestId: '', kind: 'mcp', intention: '', target: tool, detail: '', readOnly: false, canRememberForSession: false, server, args: null },
  );
  if (!hit) return null;
  return `Rule ${rules.indexOf(hit) + 1}: ${APPROVAL_RULE_DECISION_LABELS[hit.decision]}`;
}

export function ToolRow({
  tool,
  setting,
  byRule = null,
  onSet,
}: {
  tool: string;
  setting: ToolSetting;
  byRule?: string | null;
  onSet: (s: ToolSetting) => void;
}): JSX.Element {
  const label = toolLabel(tool);
  return (
    <li className={`conntools__tool${setting === 'off' ? ' is-off' : ''}`}>
      <span className="conntools__name" title={tool}>
        {label}
        {setting === null && byRule ? <span className="conntools__rule">{byRule}</span> : null}
      </span>
      <div className="segmented segmented--sm" role="radiogroup" aria-label={`${label}: allow, ask or off`}>
        {SETTINGS.map((s) => (
          <button
            key={s.value}
            type="button"
            role="radio"
            aria-checked={setting === s.value}
            title={setting === s.value ? 'Pick again to clear' : undefined}
            className={`segmented__btn tsw--${s.value}${setting === s.value ? ' is-on' : ''}`}
            onClick={() => onSet(setting === s.value ? null : s.value)}
          >
            {s.label}
          </button>
        ))}
      </div>
    </li>
  );
}
