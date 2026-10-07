# Agent payments: Plan → Act → Verify, on-chain, with x402

Status: **Labs, Monad testnet only** (2026-10-07). Mainnet is a constant away
(`PAYMENTS_MAINNET`), and stays off until the testnet build has been used for
real and reviewed.

Decisions (Brandon, 2026-10-07):
- Each bot gets **its own wallet**, held on the person's computer. Delegated
  permissions from the person's wallet (MetaMask ERC-7715/7710) come next.
- **Routines may pay inside an allowance** the person sets. Outside it, a
  scheduled run is refused -- never queued, never asked of nobody.
- The Gateway selling its own endpoints over x402 comes after the Monad
  meeting.

## The primitive

Moving money is not one more tool. It is a shape every payment goes through,
whatever asked for it -- a person, a routine, a workflow step, another bot:

1. **Plan.** Before anything is signed, the app works out exactly what will
   happen and shows it: who is paid, how much, from which wallet, on which
   network, what the simulation says the balances will be after, the gas, and
   what the spending rules say. For an x402 payment the plan is read from the
   seller's own 402 answer, and the signed authorization is simulated on chain
   (`transferWithAuthorization`, as the facilitator would send it) before it
   leaves the computer.
2. **Act.** Only a plan can be acted on. Inside the bot's allowance it goes
   ahead; above it, the person approves the plan they were shown, and the act
   refuses if what it would sign differs from what they saw. The key signs on
   this computer and is never in a prompt, a log or the database.
3. **Verify.** The receipt is read back from the chain (finality is about
   0.6 s on Monad) and checked against the plan: the Transfer log, from the
   bot's wallet, to the payee, for the amount. The payment row records the
   transaction hash and the result. A mismatch is reported as one, in red on
   the card and in the bot's reply, not smoothed over.

On Monad the plan also saves money: gas is charged on the **gas limit**, not
gas used, so the limit is set from `eth_estimateGas` plus a small margin
instead of a wallet default.

## Pieces

| Piece | Where |
|---|---|
| Chains, USDC, spending rules, the verdict | `packages/core/src/payments.ts` |
| A bot's wallet (key in the vault, address in `bot_wallet`) | `packages/server/src/payments/wallet.ts` |
| Plan, act, verify for a transfer | `packages/server/src/payments/transfer.ts` |
| x402 v2 client: 402 → plan → sign → simulate → pay → verify | `packages/server/src/payments/x402.ts` |
| Discovery: x402 Bazaar search | `packages/server/src/payments/discover.ts` |
| Tools a bot calls | `packages/server/src/payments/tools.ts` |
| The approval rule for payments | `Orchestrator.policyFor`, kind `payment` |
| Payment records | `chain_payment` (migration 40) |
| Settings → Labs switch, the bot's Wallet section | `ui/src/views/Labs.tsx`, `ui/src/components/BotWallet.tsx` |
| A paid endpoint to demo against | `scripts/x402-demo-seller.mjs` |

### Tools

| Tool | Kind | Does |
|---|---|---|
| `wallet_status` | read | Address, network, balances, the rules, what was spent today |
| `find_paid_services` | read | Searches the x402 Bazaar; says which accept Monad |
| `plan_payment` | read | Plans a USDC transfer: simulation, gas, rules verdict, a plan id |
| `send_payment` | payment | Acts on a plan id, then verifies it on chain |
| `paid_fetch` | payment | Fetches a URL; on a 402, plans, pays with x402 and verifies |
| `check_transaction` | read | Reads any transaction's receipt and transfers |

### Spending rules (only the person changes them)

- `perPaymentUsd`: the most one payment may be.
- `dailyUsd`: the most a bot may pay in a UTC day, all payments.
- `autoApproveUsd`: payments at or under this go ahead without a card while
  the person is around; above it, a card.
- `unattendedDailyUsd`: what scheduled runs may spend in a day, each payment
  still under `autoApproveUsd`. 0 means scheduled runs never pay.
- `allowedPayees`: addresses or hosts. Empty means any.

A bot cannot read its key and has no tool that changes its rules. The verdict
is computed by the daemon from the stored rules and the recorded payments,
never from anything the model says.

### Approval

`payment` is its own approval kind. It is never remembered ("always allow"),
never approvable from the phone (the relay's money rule), and acts in a dry
run only as a simulation. The policy:

1. The rules refuse it (over a cap, payee not allowed, wrong network): denied,
   with the reason, attended or not.
2. Unattended: approved only inside the unattended allowance, else denied.
3. Attended, at or under `autoApproveUsd`: approved, recorded as by policy.
4. Otherwise the person is asked, with the plan on the card.

## Not yet (in order)

1. Mainnet, behind a second switch, once testnet has been used for real.
2. MetaMask Advanced Permissions (ERC-7715) / delegation (ERC-7710): spend from
   the person's wallet under on-chain limits, no per-bot balance to fund.
3. x402 over MCP (`_meta["x402/payment"]`), so paid MCP tools (Bazaar's
   `proxy_tool_call`) work.
4. `upto` and `batch-settlement` sessions for pay-per-call budgets.
5. ERC-8004 identity per bot on Monad, and reputation feedback with the x402
   proof of payment.
6. The Gateway as an x402 seller, listed in the Bazaar and Monad's API Hub.
