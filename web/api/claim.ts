// Gives a new wallet 5 test USDC, enough to cover loan fees and try a deposit.
import { Keypair, StrKey } from '@stellar/stellar-sdk';
import { BadRequest, USDC, handler, secret } from '../server/env.js';
import { addr, i128, invoke, view } from '../server/chain.js';

const GRANT = 50_000_000n;

export const POST = handler(async ({ address }) => {
  if (typeof address !== 'string' || !StrKey.isValidContract(address)) throw new BadRequest('address must be a passkey wallet');
  if ((await view(USDC, 'balance', addr(address))) >= GRANT) throw new BadRequest('This wallet already holds test USDC');
  const treasury = Keypair.fromSecret(secret('ADMIN_SECRET'));
  return { hash: await invoke(treasury, USDC, 'transfer', addr(treasury.publicKey()), addr(address), i128(GRANT)) };
});
