/**
 * Fixture answers for earned autonomy (bots that learn, step 4): what Repo
 * Watcher does without asking, and what it used to.
 */
import type { AutonomyGrant } from '@harness/core';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const at = (agoMs: number) => new Date(Date.now() - agoMs).toISOString();

export const fixtureGrants: AutonomyGrant[] = [
  {
    id: 'grt_fx_tests',
    botId: 'bot_repo',
    fingerprint: 'shell:builtin:pnpm test --filter core',
    actionClass: 'shell',
    label: 'Run `pnpm test --filter core`',
    attendedOnly: true,
    grantedAt: at(3 * DAY),
    grantedBy: null,
    expiresAt: null,
    improvementId: 'imp_fx_tests',
    revokedAt: null,
    revokedReason: null,
    uses: 14,
  },
  {
    id: 'grt_fx_changelog',
    botId: 'bot_repo',
    fingerprint: 'write:builtin:CHANGELOG.md',
    actionClass: 'file_edit',
    label: 'Edit `CHANGELOG.md`',
    attendedOnly: false,
    grantedAt: at(2 * DAY),
    grantedBy: null,
    expiresAt: new Date(Date.now() + 5 * DAY).toISOString(),
    improvementId: 'imp_fx_changelog',
    revokedAt: null,
    revokedReason: null,
    uses: 3,
  },
  {
    id: 'grt_fx_lint',
    botId: 'bot_repo',
    fingerprint: 'shell:builtin:pnpm lint --fix',
    actionClass: 'shell',
    label: 'Run `pnpm lint --fix`',
    attendedOnly: true,
    grantedAt: at(9 * DAY),
    grantedBy: null,
    expiresAt: null,
    improvementId: 'imp_fx_lint',
    revokedAt: at(1 * DAY),
    revokedReason: 'corrected',
    uses: 6,
  },
  {
    // Ledger's earned yes, so its Approvals list shows an earned permission beside its rules.
    id: 'grt_fx_ledger_report',
    botId: 'bot_ledger',
    fingerprint: 'write:builtin:reports/payouts.md',
    actionClass: 'file_edit',
    label: 'Edit `reports/payouts.md`',
    attendedOnly: false,
    grantedAt: at(4 * DAY),
    grantedBy: null,
    expiresAt: null,
    improvementId: null,
    revokedAt: null,
    revokedReason: null,
    uses: 9,
  },
];
