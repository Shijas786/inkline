import {
  Account, Address, BASE_FEE, Contract, Keypair, TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr,
} from '@stellar/stellar-sdk';
import { PASSPHRASE, RPC_URL } from './env.js';

export const server = new rpc.Server(RPC_URL);

export async function view(contract: string, method: string, ...args: xdr.ScVal[]): Promise<any> {
  const tx = new TransactionBuilder(new Account(Keypair.random().publicKey(), '0'), {
    fee: BASE_FEE,
    networkPassphrase: PASSPHRASE,
  })
    .addOperation(new Contract(contract).call(method, ...args))
    .setTimeout(60)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
  return scValToNative(sim.result!.retval);
}

export const invoke = (kp: Keypair, contract: string, method: string, ...args: xdr.ScVal[]) =>
  submit(kp, new Contract(contract).call(method, ...args));

export async function submit(kp: Keypair, operation: xdr.Operation): Promise<string> {
  const account = await server.getAccount(kp.publicKey());
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(operation)
    .setTimeout(60)
    .build();
  const ready = await server.prepareTransaction(tx);
  ready.sign(kp);
  const sent = await server.sendTransaction(ready);
  if (sent.status === 'ERROR') throw new Error('The network refused the transaction');
  const done = await server.pollTransaction(sent.hash, { attempts: 30 });
  if (done.status !== 'SUCCESS') throw new Error(`Transaction ${sent.hash} ${done.status}`);
  return sent.hash;
}

export const addr = (a: string) => new Address(a).toScVal();
export const i128 = (v: bigint) => nativeToScVal(v, { type: 'i128' });
export const u64 = (v: bigint) => nativeToScVal(v, { type: 'u64' });
