// Submits a user's transaction through OpenZeppelin Relayer Channels, which pays
// the network fee. Only calls this app makes are accepted.
import { Address, xdr } from '@stellar/stellar-sdk';
import { ACCOUNT_WASM, BadRequest, CREDIT, USDC, handler, secret } from '../server/env.js';

const ALLOWED: Record<string, string[]> = {
  [CREDIT]: ['borrow', 'repay', 'deposit', 'withdraw'],
  [USDC]: ['transfer'],
};

function check(func: string) {
  let host: xdr.HostFunction;
  try {
    host = xdr.HostFunction.fromXdr(func, 'base64');
  } catch {
    throw new BadRequest('func is not a host function');
  }
  if (host.type === 'hostFunctionTypeInvokeContract') {
    const call = host.invokeContract;
    const contract = Address.fromScAddress(call.contractAddress).toString();
    if (!ALLOWED[contract]?.includes(call.functionName.toString())) throw new BadRequest('This call is not sponsored');
    return;
  }
  if (host.type === 'hostFunctionTypeCreateContractV2') {
    const executable = host.createContractV2.executable;
    if (executable.type === 'contractExecutableWasm' && executable.wasmHash.toXdr('hex') === ACCOUNT_WASM) return;
  }
  throw new BadRequest('This call is not sponsored');
}

export const POST = handler(async ({ func, auth }) => {
  if (typeof func !== 'string' || !Array.isArray(auth) || !auth.every((a) => typeof a === 'string')) {
    throw new BadRequest('Send { func, auth }');
  }
  check(func);
  const response = await fetch('https://channels.openzeppelin.com/testnet/', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${secret('RELAYER_API_KEY')}` },
    body: JSON.stringify({ params: { func, auth } }),
  });
  const result = await response.json();
  if (!result.success) throw new Error(result.error ?? `The relayer answered ${response.status}`);
  const { transactionId, hash, status } = result.data;
  return { success: true, data: { transactionId, hash, status } };
});
