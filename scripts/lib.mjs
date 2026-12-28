import {
  Address, BASE_FEE, Contract, Keypair, Networks, Operation, TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr,
} from '@stellar/stellar-sdk';

export const RPC_URL = 'https://soroban-testnet.stellar.org';
export const PASSPHRASE = Networks.TESTNET;
export const BLEND_POOL = 'CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF';
export const USDC = 'CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU';
export const server = new rpc.Server(RPC_URL);

export const u256 = (v) => nativeToScVal(BigInt(v), { type: 'u256' });
export const i128 = (v) => nativeToScVal(BigInt(v), { type: 'i128' });
export const u64 = (v) => nativeToScVal(BigInt(v), { type: 'u64' });
export const u32 = (v) => nativeToScVal(Number(v), { type: 'u32' });
export const addr = (v) => new Address(v).toScVal();
const bytes = (hex) => nativeToScVal(Buffer.from(hex, 'hex'), { type: 'bytes' });
const word = (v) => BigInt(v).toString(16).padStart(64, '0');
const struct = (fields) =>
  xdr.ScVal.scvMap(
    Object.keys(fields)
      .sort()
      .map((k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: fields[k] })),
  );

export const g1 = (p) => bytes(word(p[0]) + word(p[1]));
// Hosts take the imaginary part first, snarkjs writes the real part first.
export const g2 = (p) => bytes(word(p[0][1]) + word(p[0][0]) + word(p[1][1]) + word(p[1][0]));
export const verifyingKey = (vk) =>
  struct({
    alpha: g1(vk.vk_alpha_1),
    beta: g2(vk.vk_beta_2),
    gamma: g2(vk.vk_gamma_2),
    delta: g2(vk.vk_delta_2),
    ic: xdr.ScVal.scvVec(vk.IC.map(g1)),
  });
export const proofVal = (p) => struct({ a: g1(p.pi_a), b: g2(p.pi_b), c: g1(p.pi_c) });
export const claimVal = ([nullifier, issuer, borrower, minIncome, notBefore]) =>
  struct({
    nullifier: u256(nullifier),
    issuer: u256(issuer),
    borrower: u256(borrower),
    min_income: u256(minIncome),
    not_before: u256(notBefore),
  });

export async function send(kp, op) {
  const account = await server.getAccount(kp.publicKey());
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(op)
    .setTimeout(60)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
  const ready = rpc.assembleTransaction(tx, sim).build();
  ready.sign(kp);
  const sent = await server.sendTransaction(ready);
  const done = await server.pollTransaction(sent.hash, { attempts: 40 });
  if (done.status !== 'SUCCESS') throw new Error(`${sent.hash} ${done.status}`);
  return {
    hash: sent.hash,
    value: done.returnValue ? scValToNative(done.returnValue) : undefined,
    instructions: sim.transactionData.build().resources.instructions,
    fee: sim.minResourceFee,
  };
}

export const invoke = (kp, contract, method, ...args) => send(kp, new Contract(contract).call(method, ...args));

export async function view(contract, method, ...args) {
  const source = Keypair.random().publicKey();
  const { Account } = await import('@stellar/stellar-sdk');
  const tx = new TransactionBuilder(new Account(source, '0'), { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(new Contract(contract).call(method, ...args))
    .setTimeout(60)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
  return scValToNative(sim.result.retval);
}
export { Operation, Keypair };
