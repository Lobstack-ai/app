import { formatUsd, usdToCredits } from '@harness/core';
import { useAppState } from '../state/app.js';
import { formatTokens } from '../lib/format.js';
import './views.css';

function Bars({
  rows,
  total,
}: {
  rows: Array<{ key: string; label: string; usd: number; note: string }>;
  total: number;
}): JSX.Element {
  const max = Math.max(total, ...rows.map((r) => r.usd), 0.0001);
  return (
    <ul className="bars">
      {rows.map((row) => (
        <li key={row.key} className="bar">
          <span className="bar__label">{row.label}</span>
          <span className="bar__track">
            <span
              className="bar__fill"
              style={{ width: `${Math.max(1.5, (row.usd / max) * 100)}%` }}
            />
          </span>
          <span className="bar__note">{row.note}</span>
          <span className="bar__pct">
            {total > 0 ? `${Math.round((row.usd / total) * 100)}%` : '—'}
          </span>
          <span className="bar__usd">{formatUsd(row.usd)}</span>
        </li>
      ))}
    </ul>
  );
}

export function Spend(): JSX.Element {
  const state = useAppState();
  const spend = state.spend;

  if (!spend) {
    return (
      <div className="page">
        <header className="page__head">
          <h1 className="page__title">Spend</h1>
        </header>
        <div className="page__body">
          <p className="empty__note">Reading the ledger…</p>
        </div>
      </div>
    );
  }

  const month = new Date(spend.monthStart).toLocaleDateString(undefined, {
    month: 'long',
    year: 'numeric',
  });

  return (
    <div className="page">
      <header className="page__head">
        <h1 className="page__title">Spend</h1>
        <p className="page__sub">{month}, month to date.</p>
      </header>

      <div className="page__body">
        <section className="total">
          <span className="total__usd">{formatUsd(spend.totalUsd)}</span>
          <span className="total__credits">{usdToCredits(spend.totalUsd)} credits</span>
        </section>

        <section className="block">
          <h2 className="sect-title block__title">By bot</h2>
          <Bars
            total={spend.totalUsd}
            rows={spend.byBot.map((b) => ({
              key: b.botId,
              label: b.botName,
              usd: b.usd,
              note: `${b.runs} run${b.runs === 1 ? '' : 's'}`,
            }))}
          />
        </section>

        <section className="block">
          <h2 className="sect-title block__title">By model</h2>
          <Bars
            total={spend.totalUsd}
            rows={spend.byModel.map((m) => ({
              key: m.model,
              label: m.model,
              usd: m.usd,
              note: `${formatTokens(m.tokensIn)} in · ${formatTokens(m.tokensOut)} out`,
            }))}
          />
        </section>

        <p className="hint hint--strong">
          Every figure here is an estimate, computed from published per-token rates at the time of
          the call. It is not a bill.
        </p>
      </div>
    </div>
  );
}
