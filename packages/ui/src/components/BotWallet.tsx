import { useEffect, useState } from 'react';
import {
  cleanSpendingRules,
  explorerAddress,
  explorerTx,
  fromAtomic,
  normalisePayee,
  type BotWalletView,
  type ChainPayment,
  type ChainPaymentStatus,
  type Id,
  type SpendingRules,
} from '@harness/core';
import { useActions } from '../state/app.js';
import { formatRelative } from '../lib/format.js';
import { copyText } from '../lib/clipboard.js';
import { NumberField } from './NumberField.js';
import { ArrowOut, CopyIcon, Refresh, Spinner } from './Icon.js';
import './botwallet.css';

/**
 * A bot's wallet, in its profile (Labs: agent payments).
 *
 * Shown only while Settings → Labs → Agent Payments is on. The address and
 * balances are the chain's, read by the daemon each time this opens; the
 * rules are the only thing a person edits here, and they save with their own
 * button, not with the profile's Save changes: no bot tool can change them,
 * and a half-edited bot draft should never carry a spending limit along with
 * it. The payments below are the daemon's record, planned, simulated and then
 * checked against the receipt.
 */

export function BotWallet({ botId }: { botId: Id }): JSX.Element {
  const actions = useActions();
  const [view, setView] = useState<BotWalletView | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  const load = async (): Promise<void> => {
    setLoading(true);
    const got = await actions.ask('wallet.get', { botId });
    setLoading(false);
    setFailed(!got);
    if (got) setView(got);
  };

  useEffect(() => {
    setView(null);
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [botId]);

  if (!view) {
    return (
      <div className="bw">
        {loading ? (
          <p className="hint bw__loading">
            <Spinner /> Reading the wallet…
          </p>
        ) : failed ? (
          <div className="bw__line">
            <p className="hint bw__flat">Could not read this agent’s wallet.</p>
            <button type="button" className="btn btn--sm" onClick={() => void load()}>
              <Refresh size={12} /> Try Again
            </button>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <WalletPanel
      view={view}
      refreshing={loading}
      onRefresh={() => void load()}
      onCreate={async () => {
        const got = await actions.ask('wallet.create', { botId });
        if (got) setView(got);
      }}
      onSaveRules={async (rules) => {
        const got = await actions.ask('wallet.setRules', { botId, rules });
        if (got) setView(got);
        return Boolean(got);
      }}
    />
  );
}

/* ------------------------------------------------------------------ */

const STATUS_LABEL: Record<ChainPaymentStatus, string> = {
  planned: 'Planned',
  refused: 'Refused',
  sent: 'Sent',
  verified: 'Verified',
  mismatch: 'Mismatch',
  failed: 'Failed',
  expired: 'Expired',
};

const statusChip = (s: ChainPaymentStatus): string =>
  s === 'verified' ? 'chip chip--ok' : s === 'mismatch' || s === 'failed' || s === 'refused' ? 'chip chip--bad' : 'chip';

/** `0x8eE6…A4F7`: enough to tell two apart, short enough for a row. */
export const shortAddress = (a: string): string => (a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a);

const usd = (n: number): string => `$${n.toFixed(n > 0 && n < 1 ? 4 : 2).replace(/(\.\d*?[1-9])0+$/, '$1').replace(/\.0+$/, '')}`;

interface RulesDraft {
  perPaymentUsd: number;
  dailyUsd: number;
  autoApproveUsd: number;
  unattendedDailyUsd: number;
  payees: string;
}

const toDraft = (r: SpendingRules): RulesDraft => ({
  perPaymentUsd: r.perPaymentUsd,
  dailyUsd: r.dailyUsd,
  autoApproveUsd: r.autoApproveUsd,
  unattendedDailyUsd: r.unattendedDailyUsd,
  payees: r.allowedPayees.join('\n'),
});

const payeeLines = (text: string): string[] =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

/** The panel itself, given what `wallet.get` answered. Separate so it can be drawn without a daemon. */
export function WalletPanel({
  view,
  refreshing = false,
  onRefresh,
  onCreate,
  onSaveRules,
}: {
  view: BotWalletView;
  refreshing?: boolean;
  onRefresh: () => void;
  onCreate: () => Promise<void>;
  onSaveRules: (rules: SpendingRules) => Promise<boolean>;
}): JSX.Element {
  const { wallet, network } = view;
  const [creating, setCreating] = useState(false);
  const [copied, setCopied] = useState(false);

  if (!wallet) {
    return (
      <div className="bw">
        <p className="hint bw__flat">
          No wallet yet. A wallet gives this agent its own address on {network.name}; the key is encrypted on this
          computer and is never shown to the agent.
        </p>
        {view.enabled ? null : (
          <p className="hint">Agent payments are off. Turn them on in Settings › Advanced › Early features to create one.</p>
        )}
        <div className="row-gap">
          <button
            type="button"
            className="btn btn--primary btn--sm"
            disabled={creating || !view.enabled}
            onClick={() => {
              setCreating(true);
              void onCreate().finally(() => setCreating(false));
            }}
          >
            {creating ? <Spinner /> : null}
            {creating ? 'Creating…' : 'Create wallet'}
          </button>
        </div>
      </div>
    );
  }

  const { native, usdc, error } = view.balances;
  const balances = error
    ? null
    : `${network.native.symbol} ${native ?? '—'} · USDC ${usdc ?? '—'}`;

  return (
    <div className="bw">
      <div className="bw__head">
        <span className="bw__net">{network.name}</span>
        {network.testnet ? <span className="chip">Testnet</span> : null}
        <span className="bw__spacer" />
        <button
          type="button"
          className="bw__icon"
          aria-label="Refresh the wallet"
          title="Read the balances and payments again"
          disabled={refreshing}
          onClick={onRefresh}
        >
          {refreshing ? <Spinner /> : <Refresh size={13} />}
        </button>
      </div>

      <div className="bw__card">
        <span className="label bw__cap">Address</span>
        <code className="bw__addr">{wallet.address}</code>
        <div className="bw__actions">
          <button
            type="button"
            className="btn btn--sm"
            onClick={() =>
              void copyText(wallet.address).then((ok) => {
                setCopied(ok);
                if (ok) setTimeout(() => setCopied(false), 1600);
              })
            }
          >
            <CopyIcon size={12} /> {copied ? 'Copied' : 'Copy'}
          </button>
          <a className="btn btn--sm btn--quiet" href={explorerAddress(network, wallet.address)} target="_blank" rel="noreferrer noopener">
            View on Explorer <ArrowOut size={12} />
          </a>
        </div>
        <span className="label bw__cap">Balance</span>
        {balances ? <span className="bw__balances">{balances}</span> : <span className="bw__err">{error}</span>}
      </div>

      {network.faucets && network.faucets.length > 0 ? (
        <>
          <p className="hint">Send test MON (for gas) and test USDC to this address.</p>
          <div className="bw__faucets">
            {network.faucets.map((f) => (
              <a key={f.url} className="linkish bw__faucet" href={f.url} target="_blank" rel="noreferrer noopener">
                {f.label}
                <ArrowOut size={11} />
              </a>
            ))}
          </div>
        </>
      ) : null}

      <RulesForm rules={wallet.rules} onSave={onSaveRules} />

      <h4 className="sub-title">Recent payments</h4>
      <p className="bw__today">
        Today: <strong>{usd(view.spent.todayUsd)}</strong> spent of {usd(wallet.rules.dailyUsd)} a day
        {view.spent.unattendedTodayUsd > 0 ? `, ${usd(view.spent.unattendedTodayUsd)} of it by scheduled runs` : ''}.
      </p>
      {view.payments.length === 0 ? (
        <p className="hint">None yet. Every payment this agent plans shows here, including the ones its rules refuse.</p>
      ) : (
        <ul className="bw__pays" aria-label="Recent payments">
          {view.payments.slice(0, 8).map((p) => (
            <PaymentRow key={p.id} payment={p} view={view} />
          ))}
        </ul>
      )}
    </div>
  );
}

function PaymentRow({ payment: p, view }: { payment: ChainPayment; view: BotWalletView }): JSX.Element {
  let amount: string;
  try {
    amount = fromAtomic(BigInt(p.amount), view.network.usdc.decimals);
  } catch {
    amount = String(p.amountUsd);
  }
  const why = p.verification ?? p.plan.verdict.why;
  return (
    <li className="bw__pay">
      <span className={statusChip(p.status)}>{STATUS_LABEL[p.status]}</span>
      <span className="bw__what">
        <span className="bw__amt">{amount} USDC</span> to {p.host ?? shortAddress(p.payTo)}
        {p.kind === 'x402' ? <span className="bw__kind"> · x402</span> : null}
      </span>
      <span className="bw__when">{formatRelative(p.createdAt)}</span>
      {why ? <span className="bw__why">{why}</span> : null}
      {p.txHash ? (
        <a className="linkish bw__tx" href={explorerTx(view.network, p.txHash)} target="_blank" rel="noreferrer noopener">
          Transaction {shortAddress(p.txHash)}
          <ArrowOut size={11} />
        </a>
      ) : null}
    </li>
  );
}

/* ------------------------------------------------------------------ */

const RULES: { key: Exclude<keyof RulesDraft, 'payees'>; label: string; hint?: string; step: number }[] = [
  { key: 'perPaymentUsd', label: 'Per payment', step: 0.5 },
  { key: 'dailyUsd', label: 'Per day', hint: 'Every payment counted, UTC day.', step: 1 },
  { key: 'autoApproveUsd', label: 'Approve automatically up to', hint: 'Over this, you approve each one.', step: 0.05 },
  { key: 'unattendedDailyUsd', label: 'Scheduled runs may spend per day', hint: '0 means scheduled runs never pay.', step: 0.05 },
];

function RulesForm({ rules, onSave }: { rules: SpendingRules; onSave: (rules: SpendingRules) => Promise<boolean> }): JSX.Element {
  const [draft, setDraft] = useState<RulesDraft>(() => toDraft(rules));
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const stored = JSON.stringify(rules);
  useEffect(() => setDraft(toDraft(rules)), [stored]); // eslint-disable-line react-hooks/exhaustive-deps

  const dirty = JSON.stringify(toDraft(rules)) !== JSON.stringify(draft);
  const bad = payeeLines(draft.payees).filter((l) => normalisePayee(l) === null);

  const save = async (): Promise<void> => {
    setSaving(true);
    const ok = await onSave(
      cleanSpendingRules({
        perPaymentUsd: draft.perPaymentUsd,
        dailyUsd: draft.dailyUsd,
        autoApproveUsd: draft.autoApproveUsd,
        unattendedDailyUsd: draft.unattendedDailyUsd,
        allowedPayees: payeeLines(draft.payees),
      }),
    );
    setSaving(false);
    setSaved(ok);
  };

  return (
    <form
      className="bw__rules"
      onSubmit={(e) => {
        e.preventDefault();
        if (dirty && !saving && bad.length === 0) void save();
      }}
    >
      <h4 className="sub-title">Spending rules</h4>
      {RULES.map((r) => (
        <div key={r.key} className="bw__rule">
          <span className="bw__rule-text">
            <span className="bw__rule-label">{r.label}</span>
            {r.hint ? <span className="bw__rule-hint">{r.hint}</span> : null}
          </span>
          <NumberField
            value={draft[r.key]}
            min={0}
            step={r.step}
            unit="$"
            ariaLabel={`${r.label}, in US dollars`}
            onChange={(v) => {
              setSaved(false);
              setDraft((d) => ({ ...d, [r.key]: v }));
            }}
          />
        </div>
      ))}
      <label className="stack bw__payees">
        <span className="label">Allowed payees</span>
        <textarea
          className={`field field--mono${bad.length > 0 ? ' is-bad' : ''}`}
          rows={3}
          spellCheck={false}
          placeholder={'api.example.com\n0x…'}
          value={draft.payees}
          aria-invalid={bad.length > 0}
          onChange={(e) => {
            setSaved(false);
            setDraft((d) => ({ ...d, payees: e.target.value }));
          }}
        />
        {bad.length > 0 ? (
          <span className="err">
            Not a host or a 0x address: {bad.join(', ')}. Fix or remove {bad.length === 1 ? 'it' : 'them'} to save.
          </span>
        ) : (
          <span className="hint">One per line: hosts or 0x addresses. Empty means it may pay anyone.</span>
        )}
      </label>
      <div className="bw__save">
        <button type="submit" className="btn btn--primary btn--sm" disabled={!dirty || saving || bad.length > 0}>
          {saving ? <Spinner /> : null}
          {saving ? 'Saving…' : 'Save rules'}
        </button>
        <span className="hint hint--inline">
          {saved && !dirty ? 'Saved. They apply to the next payment.' : dirty ? 'Saved on their own, not with Save changes.' : 'Only you can change these; no agent can.'}
        </span>
      </div>
    </form>
  );
}
