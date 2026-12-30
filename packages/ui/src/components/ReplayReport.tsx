import { replayHeadline, type ReplayCase, type ReplayReport } from '@harness/core';
import './skillHistory.css';

/**
 * What a replay test found (bots that learn, step 3): each past run, as it was
 * and with the change, side by side; the checks that decided it; the judge's
 * reason; and the totals ("Better in 2 of 3 · $0.03").
 *
 * Plain words and no red: "Worse" is information about an edit, not an error.
 * The two outputs sit in two columns at desk width and stack on a phone.
 */

const VERDICT: Record<ReplayCase['verdict'], string> = {
  better: 'Better with the change',
  worse: 'Better without it',
  tie: 'No clear difference',
};

export function ReplayReportView({
  report,
  candidateLabel = 'With the change',
}: {
  report: ReplayReport;
  candidateLabel?: string;
}): JSX.Element {
  return (
    <section className="replay" aria-label="Test result">
      <p className="replay__headline">{replayHeadline(report)}</p>
      {report.note ? <p className="hint">{report.note}</p> : null}
      {report.cases.length > 0 ? (
        <p className="hint">
          Each past task was run again in a dry run, once as it was and once with the change. Nothing
          real happened in either.
        </p>
      ) : null}
      <ol className="replay__cases">
        {report.cases.map((c, i) => (
          <li key={`${c.runId}-${i}`} className="replay__case">
            <div className="replay__case-head">
              <span className="replay__prompt">{c.prompt}</span>
              <span className={`replay__verdict replay__verdict--${c.verdict}`}>{VERDICT[c.verdict]}</span>
            </div>
            <div className="replay__pair">
              <figure className="replay__side">
                <figcaption className="label">As it was</figcaption>
                <pre className="replay__out">{c.baselineOutput || '(no reply)'}</pre>
              </figure>
              <figure className="replay__side">
                <figcaption className="label">{candidateLabel}</figcaption>
                <pre className="replay__out">{c.candidateOutput || '(no reply)'}</pre>
              </figure>
            </div>
            {c.checks.length > 0 ? (
              <ul className="replay__checks">
                {c.checks.map((k) => (
                  <li key={k.name}>
                    <span className="replay__check-name">{k.name}</span>
                    <span>As it was: {k.baseline ? 'yes' : 'no'}</span>
                    <span>With the change: {k.candidate ? 'yes' : 'no'}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            <p className="replay__judge">
              <span className="label">Judge</span> {c.judge.reason}
            </p>
          </li>
        ))}
      </ol>
    </section>
  );
}
