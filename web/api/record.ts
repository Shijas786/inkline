// Puts a proof check on chain, accepted or rejected. The relayer skips calls that
// write no state, so a separate account submits this one. It is not the keeper:
// draining it must not stop repayments from being credited.
import { Address, Keypair, Operation, xdr } from '@stellar/stellar-sdk';
import { BadRequest, CREDIT, handler, secret } from '../server/env.js';
import { submit } from '../server/chain.js';

export const POST = handler(async ({ func }) => {
  let host: xdr.HostFunction;
  try {
    host = xdr.HostFunction.fromXdr(func, 'base64');
  } catch {
    throw new BadRequest('func is not a host function');
  }
  if (
    host.type !== 'hostFunctionTypeInvokeContract' ||
    Address.fromScAddress(host.invokeContract.contractAddress).toString() !== CREDIT ||
    host.invokeContract.functionName.toString() !== 'check_proof'
  ) {
    throw new BadRequest('Only proof checks can be recorded');
  }
  const recorder = Keypair.fromSecret(secret('RECORDER_SECRET'));
  return { hash: await submit(recorder, Operation.invokeHostFunction({ func: host, auth: [] })) };
});
