// Gives each new passkey wallet 2 test USDC once, enough for loan fees and a try
// at lending. The treasury is its own small account, and it notes every wallet it
// has paid in a data entry, so the limit holds without a database.
import { Address, Keypair, Operation, StrKey, xdr } from '@stellar/stellar-sdk';
import { ACCOUNT_WASM, BadRequest, USDC, handler, secret } from '../server/env.js';
import { addr, i128, invoke, server, submitClassic } from '../server/chain.js';

const GRANT = 20_000_000n;

async function isPasskeyWallet(address: string): Promise<boolean> {
  const { val } = await server.getContractData(address, xdr.ScVal.scvLedgerKeyContractInstance());
  if (val.type !== 'contractData') return false;
  const instance = val.contractData.val;
  if (instance.type !== 'scvContractInstance') return false;
  const executable = instance.instance.executable;
  return executable.type === 'contractExecutableWasm' && executable.wasmHash.toXdr('hex') === ACCOUNT_WASM;
}

async function alreadyPaid(treasury: string, address: string): Promise<boolean> {
  const key = xdr.LedgerKey.data(
    new xdr.LedgerKeyData({ accountId: Keypair.fromPublicKey(treasury).xdrAccountId(), dataName: address }),
  );
  return (await server.getLedgerEntries(key)).entries.length > 0;
}

export const POST = handler(async ({ address }) => {
  if (typeof address !== 'string' || !StrKey.isValidContract(address)) throw new BadRequest('address must be a passkey wallet');
  if (!(await isPasskeyWallet(address).catch(() => false))) throw new BadRequest('address must be a passkey wallet');
  const treasury = Keypair.fromSecret(secret('TREASURY_SECRET'));
  if (await alreadyPaid(treasury.publicKey(), address)) throw new BadRequest('This wallet already had its test USDC');
  // Noted before paying: two requests at once collide on the account sequence.
  await submitClassic(treasury, Operation.manageData({ name: address, value: '1' }));
  return { hash: await invoke(treasury, USDC, 'transfer', addr(treasury.publicKey()), new Address(address).toScVal(), i128(GRANT)) };
});
