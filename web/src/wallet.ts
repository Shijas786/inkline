import { Contract, contract, scValToNative, type xdr } from '@stellar/stellar-sdk';
import { IndexedDBStorage, SmartAccountKit } from 'smart-account-kit';
import { PASSPHRASE, RPC_URL, claimVal, explain, post, proofVal, server, CREDIT, type Groth16Proof, type Signals } from './chain';

export const kit = new SmartAccountKit({
  rpcUrl: RPC_URL,
  networkPassphrase: PASSPHRASE,
  accountWasmHash: 'c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1',
  webauthnVerifierAddress: 'CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F',
  storage: new IndexedDBStorage(),
  relayerUrl: `${location.origin}/api/relay`,
  rpName: 'Inkline',
});

export async function createWallet(): Promise<string> {
  const label = `Inkline ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`;
  const result = await kit.createWallet('Inkline', label, { autoSubmit: true });
  if (result.submitResult && !result.submitResult.success) throw new Error(explain(result.submitResult.error));
  return result.contractId;
}

export async function restoreWallet(prompt: boolean): Promise<string | null> {
  const result = await kit.connectWallet(prompt ? { prompt: true } : undefined);
  return result?.contractId ?? null;
}

/** Signs one contract call with the passkey and sends it with fees sponsored. */
export async function call(target: string, method: string, args: xdr.ScVal[]): Promise<{ hash: string; value: any }> {
  const tx = await contract.AssembledTransaction.buildWithOp(new Contract(target).call(method, ...args), {
    contractId: target,
    method,
    networkPassphrase: PASSPHRASE,
    rpcUrl: RPC_URL,
    publicKey: kit.deployerPublicKey,
    parseResultXdr: (value: xdr.ScVal) => scValToNative(value),
  } as any);
  const result = await kit.signAndSubmit(tx as any);
  if (!result.success) throw new Error(explain(result.error));
  return { hash: result.hash, value: await returned(result.hash) };
}

/** Records a proof check on chain. Needs no wallet: anyone can run it. */
export async function recordCheck(signals: Signals, proof: Groth16Proof): Promise<{ hash: string; value: boolean }> {
  const op = new Contract(CREDIT).call('check_proof', claimVal(signals), proofVal(proof));
  const func = (op as any).body.invokeHostFunctionOp.hostFunction.toXdr('base64') as string;
  const { hash } = await post<{ hash: string }>('record', { func });
  return { hash, value: await returned(hash) };
}

async function returned(hash: string): Promise<any> {
  const done = await server.pollTransaction(hash, { attempts: 40 });
  if (done.status !== 'SUCCESS') throw new Error('The transaction failed on chain');
  return done.returnValue ? scValToNative(done.returnValue) : undefined;
}
