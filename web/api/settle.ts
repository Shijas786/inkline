// The keeper. Finds plain USDC transfers that reached a loan's W address and
// credits them. POST checks one loan while its borrower waits. GET runs daily
// (vercel.json) over every open loan, well inside the RPC's seven days of events,
// so a payment is credited even if nobody opens the app again.
import { createHash } from 'node:crypto';
import { Address, Keypair, nativeToScVal, rpc, scValToNative, xdr } from '@stellar/stellar-sdk';
import { BadRequest, CREDIT, USDC, failedWith, handler, secret } from '../server/env.js';
import { i128, invoke, server, u64, view } from '../server/chain.js';

const symbol = (s: string) => xdr.ScVal.scvSymbol(s).toXdr('base64');
const FILTERS: rpc.Api.EventFilter[] = [
  { type: 'contract', contractIds: [USDC], topics: [[symbol('transfer'), '*', new Address(CREDIT).toScVal().toXdr('base64'), '**']] },
  { type: 'contract', contractIds: [CREDIT], topics: [[symbol('repay'), '**']] },
];

interface Transfer { id: string; txHash: string; loan: bigint; amount: bigint }

/** Transfers to W addresses since a time, without those `repay` already credited. */
async function transfersSince(seconds: number): Promise<Transfer[]> {
  const { latestLedger, oldestLedger } = await server.getHealth();
  // Ledgers close more slowly than every 2 seconds, so this starts early enough.
  const age = Math.ceil((Date.now() / 1000 - seconds) / 2) + 60;
  const events: rpc.Api.EventResponse[] = [];
  let page = await server.getEvents({ startLedger: Math.max(oldestLedger + 20, latestLedger - age), limit: 1000, filters: FILTERS });
  for (let last = ''; ; last = page.cursor, page = await server.getEvents({ cursor: page.cursor, limit: 1000, filters: FILTERS })) {
    events.push(...page.events);
    // A cursor packs the ledger into its high 32 bits.
    if (page.cursor === last || Number(BigInt(page.cursor.split('-')[0]) >> 32n) >= latestLedger) break;
  }

  const credited = new Set(events.filter((e) => e.contractId?.toString() === CREDIT).map((e) => e.txHash));
  return events
    .filter((e) => e.contractId?.toString() === USDC && !credited.has(e.txHash))
    .map((e) => ({ e, value: scValToNative(e.value) }))
    .filter(({ value }) => typeof value === 'object' && value?.to_muxed_id !== undefined)
    .map(({ e, value }) => ({ id: e.id, txHash: e.txHash, loan: BigInt(value.to_muxed_id), amount: BigInt(value.amount) }));
}

async function settle(transfers: Transfer[]) {
  const keeper = Keypair.fromSecret(secret('KEEPER_SECRET'));
  const settled: { transfer: string; settlement: string; amount: string }[] = [];
  for (const t of transfers) {
    const receipt = createHash('sha256').update(t.id).digest();
    try {
      const settlement = await invoke(keeper, CREDIT, 'settle', u64(t.loan), i128(t.amount), nativeToScVal(receipt, { type: 'bytes' }));
      settled.push({ transfer: t.txHash, settlement, amount: String(t.amount) });
    } catch (error) {
      // No such loan, loan closed, transfer settled before, or nothing uncredited left.
      if (!failedWith(error, 9, 10, 11, 12)) throw error;
    }
  }
  return { settled };
}

export const POST = handler(async ({ loanId }) => {
  if (!/^\d{1,18}$/.test(String(loanId))) throw new BadRequest('loanId is not valid');
  const id = BigInt(loanId);
  const loan = await view(CREDIT, 'loan', u64(id));
  if (loan.status !== 0) return { settled: [] };
  return settle((await transfersSince(Number(loan.opened_at))).filter((t) => t.loan === id));
});

export const GET = handler(async (_, request) => {
  if (request.headers.get('authorization') !== `Bearer ${secret('CRON_SECRET')}`) throw new BadRequest('Only the daily run can do this');
  return settle(await transfersSince(0));
});
