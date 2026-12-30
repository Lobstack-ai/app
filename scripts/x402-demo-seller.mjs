#!/usr/bin/env node
/**
 * A real x402 v2 seller on Monad testnet, for showing a bot pay.
 *
 *   node scripts/x402-demo-seller.mjs --pay-to 0xYourAddress [--price 0.01] [--port 4021]
 *
 * It serves one paid resource, GET /monad/status: the testnet's latest block,
 * gas price and the time it took to read them -- live data, worth a cent. A
 * request without payment gets 402 with PAYMENT-REQUIRED (USDC on
 * eip155:10143, scheme `exact`). A request with PAYMENT-SIGNATURE is verified
 * and settled by Monad's own facilitator, and the answer carries
 * PAYMENT-RESPONSE with the settlement transaction.
 *
 * The seller holds no key: the facilitator pays gas and submits the buyer's
 * signed authorization. `--pay-to` is any address you control -- a second
 * bot's wallet makes the best demo: one bot sells, another buys.
 *
 * In the app, with Settings → Labs → Payments on and the bot's wallet funded:
 *   "Get the Monad testnet status from http://localhost:4021/monad/status, pay up to 0.05"
 */
import { createServer } from 'node:http';
import { HTTPFacilitatorClient } from '@x402/core/server';
import { decodePaymentSignatureHeader, encodePaymentRequiredHeader, encodePaymentResponseHeader } from '@x402/core/http';

const args = new Map();
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i]?.replace(/^--/, ''), process.argv[i + 1]);
const payTo = args.get('pay-to');
if (!payTo || !/^0x[0-9a-fA-F]{40}$/.test(payTo)) {
  console.error('Usage: node scripts/x402-demo-seller.mjs --pay-to 0xYourAddress [--price 0.01] [--port 4021]');
  process.exit(1);
}
const price = Number(args.get('price') ?? '0.01');
if (!(price > 0 && price <= 1)) {
  console.error('--price is in USDC, between 0 and 1.');
  process.exit(1);
}
const port = Number(args.get('port') ?? '4021');

const NETWORK = 'eip155:10143';
const USDC = '0x534b2f3A21130d7a60830c2Df862319e593943A3';
const RPC = 'https://testnet-rpc.monad.xyz';
const facilitator = new HTTPFacilitatorClient({ url: 'https://x402-facilitator.molandak.org' });
const amount = String(Math.round(price * 1e6));

const requirements = {
  scheme: 'exact',
  network: NETWORK,
  asset: USDC,
  amount,
  payTo,
  maxTimeoutSeconds: 120,
  extra: { name: 'USDC', version: '2' },
};

async function rpc(method, params = []) {
  const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  return (await r.json()).result;
}

async function status() {
  const t0 = Date.now();
  const [block, gas] = await Promise.all([rpc('eth_blockNumber'), rpc('eth_gasPrice')]);
  return { network: 'Monad testnet', chainId: 10143, block: Number(block), gasPriceGwei: Number(BigInt(gas)) / 1e9, readInMs: Date.now() - t0, at: new Date().toISOString() };
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${port}`);
  if (url.pathname !== '/monad/status') {
    res.writeHead(404, { 'content-type': 'application/json' }).end('{"error":"try GET /monad/status"}');
    return;
  }
  const resource = { url: `http://localhost:${port}/monad/status`, description: 'Monad testnet live status: block, gas price', mimeType: 'application/json' };
  const sig = req.headers['payment-signature'];
  if (!sig) {
    const required = { x402Version: 2, resource, accepts: [requirements] };
    res.writeHead(402, { 'payment-required': encodePaymentRequiredHeader(required), 'content-type': 'application/json' }).end('{}');
    console.log(`402  asked ${price} USDC`);
    return;
  }
  try {
    const payload = decodePaymentSignatureHeader(String(sig));
    const verified = await facilitator.verify(payload, requirements);
    if (!verified.isValid) {
      res.writeHead(402, { 'content-type': 'application/json' }).end(JSON.stringify({ error: verified.invalidReason ?? 'invalid payment' }));
      console.log(`402  refused: ${verified.invalidReason}`);
      return;
    }
    const body = JSON.stringify(await status());
    const settled = await facilitator.settle(payload, requirements);
    if (!settled.success) {
      res.writeHead(402, { 'content-type': 'application/json' }).end(JSON.stringify({ error: settled.errorReason ?? 'settlement failed' }));
      console.log(`402  settlement failed: ${settled.errorReason}`);
      return;
    }
    res.writeHead(200, { 'payment-response': encodePaymentResponseHeader(settled), 'content-type': 'application/json' }).end(body);
    console.log(`200  paid ${price} USDC by ${settled.payer}  tx ${settled.transaction}`);
  } catch (err) {
    res.writeHead(500, { 'content-type': 'application/json' }).end(JSON.stringify({ error: String(err?.message ?? err) }));
    console.log(`500  ${err?.message ?? err}`);
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log(`x402 seller on http://localhost:${port}/monad/status`);
  console.log(`  ${price} USDC a request on Monad testnet, paid to ${payTo}, settled by Monad's facilitator`);
});
