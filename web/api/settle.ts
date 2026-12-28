// The keeper. Finds plain USDC transfers that reached a loan's W address and
// credits them. The contract only accepts a settlement backed by USDC it holds
// and has not credited, and each transfer event settles once.
import { createHash } from 'node:crypto';
import { Address, Keypair, nativeToScVal, rpc, scValToNative, xdr } from '@stellar/stellar-sdk';
import { BadRequest, CREDIT, USDC, handler, secret } from '../server/env.js';
import { i128, invoke, server, u64 } from '../server/chain.js';

const WINDOW = 4_000;
const symbol = (s: string) => xdr.ScVal.scvSymbol(s).toXdr('base64');

export const POST = handler(async ({ loanId }) => {
  if (!/^\d{1,18}$/.test(String(loanId))) throw new BadRequest('loanId is not valid');
  const wanted = BigInt(loanId);
  const { sequence } = await server.getLatestLedger();
  const events = [];
  const filters: rpc.Api.EventFilter[] = [
    { type: 'contract', contractIds: [USDC], topics: [[symbol('transfer'), '*', new Address(CREDIT).toScVal().toXdr('base64'), '**']] },
    { type: 'contract', contractIds: [CREDIT], topics: [[symbol('repay'), '**']] },
  ];
  let page = await server.getEvents({ startLedger: sequence - WINDOW, limit: 1000, filters });
  events.push(...page.events);
  while (page.events.length === 1000) {
    page = await server.getEvents({ cursor: page.cursor, limit: 1000, filters });
    events.push(...page.events);
  }

  // `repay` moves USDC to the same W address but credits it in the same call.
  const alreadyCredited = new Set(
    events.filter((e) => e.contractId?.toString() === CREDIT).map((e) => e.txHash),
  );
  const keeper = Keypair.fromSecret(secret('KEEPER_SECRET'));
  const settled: { transfer: string; settlement: string; amount: string }[] = [];
  for (const event of events) {
    if (event.contractId?.toString() !== USDC || alreadyCredited.has(event.txHash)) continue;
    const value = scValToNative(event.value);
    if (typeof value !== 'object' || BigInt(value.to_muxed_id ?? -1) !== wanted) continue;
    const receipt = createHash('sha256').update(event.id).digest();
    try {
      const settlement = await invoke(
        keeper, CREDIT, 'settle', u64(wanted), i128(BigInt(value.amount)), nativeToScVal(receipt, { type: 'bytes' }),
      );
      settled.push({ transfer: event.txHash, settlement, amount: String(value.amount) });
    } catch (error) {
      // 11: this receipt was settled before. 12: nothing uncredited is left.
      if (!/Error\(Contract, #1[12]\)/.test(String(error))) throw error;
    }
  }
  return { settled };
});
