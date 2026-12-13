import { useMemo, useRef, useState } from 'react';
import { formatUsd, modelsForRuntime, presetOf, botRuntime, type Bot } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { BillToSuggestions } from '../../components/BillTo.js';
import { RoutingLimits } from '../../components/RoutingControls.js';
import { WebSearchKeys } from '../../components/WebSearchKeys.js';
import { Collapsible } from '../../components/Collapsible.js';
import { imageToLogo } from '../../lib/avatarImage.js';
import { Group, Pill, PillSelect, Row, Saved, SectionHead, SwitchRow, useSaveOnBlur } from './ui.js';
import { useComputerStatus, platformName } from './computerStatus.js';
import { DataGroup, RunsOnGroup } from './Computer.js';

/*
 * Settings › Advanced: what most people never need, in one place
 * (app sweep, 2026-12-13).
 *
 *   Early features   desktop control, agents that learn, agent payments
 *   Documents        who work is billed to, and the logo on exports
 *   Model routing    which companies and models agents may use: the whole
 *                    workspace's limits, and each agent's own narrower ones
 *                    (what was the agent's "Model limits"); an agent itself
 *                    keeps only Auto / Best / Pick one
 *   Web search       optional search keys
 *   Where it runs    this computer, or a server
 *   Data             the files, the log, the key that locks saved secrets
 *   Model prices     the price list Spend is worked out from, with
 *                    Show advanced on
 *
 * Every control here is the one that was elsewhere; nothing it stores changed.
 */

export function AdvancedSection(): JSX.Element {
  const state = useAppState();
  return (
    <>
      <SectionHead title="Advanced" />
      <EarlyFeaturesGroup />
      <DocumentsGroup />
      <ModelRoutingGroup />
      <AgentLimitsGroup />
      <WebSearchKeys />
      <RunsOnGroup />
      <DataGroup />
      {state.simple ? null : <ModelPricesGroup />}
    </>
  );
}

/**
 * What was Labs: each early feature is one switch. Desktop control's apps,
 * its stop button and its record are under What agents can do, with the
 * other things an agent may or may not touch.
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
    <Group id="early" label="Early features" note="Money, deleting and new recipients always ask, whatever is on here.">
      <SwitchRow
        name="Desktop control"
        hint={
          unsupported
            ? `Built for macOS and Windows; not available on ${platformName(status) || 'this computer'}`
            : 'Agents use the apps you list under What agents can do, asking at every step'
        }
        checked={desktop}
        disabled={status ? !status.supported : true}
        onChange={(on) => void actions.updateWorkspace({ labsDesktop: on })}
      />
      {/* One switch for the three stored flags (measuring, suggestions,
          earned autonomy); each agent can still opt out of the last two. */}
      <SwitchRow
        name="Agents that learn"
        hint="Suggested notes, and fewer asks once an agent has earned it"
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

/** Who the work is billed to, and the letterhead on every document an agent exports. */
function DocumentsGroup(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const billTo = useSaveOnBlur(state.workspace?.billTo ?? '', (next) =>
    actions.updateWorkspace({ billTo: next.trim() ? next : null }),
  );
  return (
    <Group id="documents" label="Documents">
      <Row
        name="Bill to"
        hint={billTo.state === 'idle' ? 'Who your agents’ work is for, on every run and in Spend' : <Saved state={billTo.state} />}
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
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
              }}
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
      lead={<span className={`sx-logo${logo ? '' : ' is-empty'}`}>{logo ? <img src={logo} alt="Workspace logo" /> : null}</span>}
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
 * Model routing for the whole workspace: the limits every agent starts from.
 * An agent's own limits (below) can narrow these and never widen them.
 */
function ModelRoutingGroup(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  return (
    <Group id="model-routing" label="Model routing" note="Every agent starts from these. One agent can be narrowed below, never widened.">
      <div className="sx-card__body">
        <RoutingLimits
          scope="workspace"
          value={state.workspace?.modelRouting ?? null}
          engine={state.engine}
          models={modelsForRuntime(state.models, null)}
          onChange={(modelRouting) => void actions.updateWorkspace({ modelRouting })}
        />
      </div>
    </Group>
  );
}

/**
 * One agent's own model limits: what was "Model limits" in its Brain tab.
 * Saved at once, the same field the agent's profile wrote (`routing.constraints`),
 * with its Auto / Best / Pick choice kept as it was. An agent that runs on
 * another program has no models here to limit, so it is not offered.
 */
export function AgentLimitsGroup(): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  const bots = useMemo(() => state.bots.filter((b) => !b.archived && botRuntime(b) === null), [state.bots]);
  const [pick, setPick] = useState<string>('');
  const bot: Bot | undefined = bots.find((b) => b.id === pick) ?? bots[0];
  if (!bot) return null;
  const limited = bots.filter((b) => b.routing?.constraints).map((b) => b.name);
  return (
    <Group
      id="agent-limits"
      label="One agent’s limits"
      note={limited.length > 0 ? `Narrowed now: ${limited.join(', ')}.` : 'No agent is narrowed yet: each uses the limits above.'}
    >
      <Row
        name="Agent"
        control={
          <PillSelect<string>
            value={bot.id}
            options={bots.map((b) => ({ value: b.id, label: b.name }))}
            ariaLabel="Which agent’s limits"
            onChange={setPick}
          />
        }
      />
      <div className="sx-card__body">
        <RoutingLimits
          key={bot.id}
          scope="agent"
          value={bot.routing?.constraints ?? null}
          inherited={state.workspace?.modelRouting ?? null}
          engine={state.engine}
          models={modelsForRuntime(state.models, null)}
          onChange={(constraints) =>
            void actions.updateBot(bot.id, {
              routing: { preset: presetOf(bot.modelPolicy, bot.routing), ...(constraints ? { constraints } : {}) },
            })
          }
        />
      </div>
    </Group>
  );
}

/** A read-only price list of unbounded height: folded, with the count showing. */
function ModelPricesGroup(): JSX.Element {
  const state = useAppState();
  /* Models only: an agent program like Claude Code isn't a model and has no Lobstack price. */
  const models = modelsForRuntime(state.models, null);
  return (
    <Group id="prices" label="Model prices" bare>
      <Collapsible label="Models" count={models.length} summary="the prices Spend is worked out from">
        <div className="table-scroll">
          <table className="table table--dense">
            <thead>
              <tr>
                <th scope="col">Model</th>
                <th scope="col">Tier</th>
                <th scope="col" className="table__right">
                  In, per million tokens
                </th>
                <th scope="col" className="table__right">
                  Out, per million tokens
                </th>
                <th scope="col" className="table__right">
                  Repeated input
                </th>
              </tr>
            </thead>
            <tbody>
              {models.length === 0 ? (
                <tr>
                  <td colSpan={5} className="table__empty">
                    The AI account hasn’t said which models it offers.
                  </td>
                </tr>
              ) : (
                models.map((model) => (
                  <tr key={model.id}>
                    <td>
                      <span className="cell-model">{model.name}</span>
                      <span className="cell-id mono">{model.id}</span>
                    </td>
                    <td>
                      <span className="chip">{model.tier}</span>
                    </td>
                    <td className="table__right num">{formatUsd(model.inputUsdPerMTok)}</td>
                    <td className="table__right num">{formatUsd(model.outputUsdPerMTok)}</td>
                    <td className="table__right num">{formatUsd(model.cachedInputUsdPerMTok)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <p className="hint">Published prices. Input a model has just seen again costs about a tenth of new input.</p>
      </Collapsible>
    </Group>
  );
}
