import {
  Account, Address, BASE_FEE, Contract, Keypair, Networks, TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr,
} from '@stellar/stellar-sdk';
import deployment from './deployment.json';

export const { credit: CREDIT, usdc: USDC, blendPool: BLEND_POOL, deployTx: DEPLOY_TX } = deployment;
export const RPC_URL = 'https://soroban-testnet.stellar.org';
export const PASSPHRASE = Networks.TESTNET;
export const server = new rpc.Server(RPC_URL);
export const UNIT = 10_000_000n;

export const txUrl = (hash: string) => `https://stellar.expert/explorer/testnet/tx/${hash}`;
export const contractUrl = (id: string) => `https://stellar.expert/explorer/testnet/contract/${id}`;
export const short = (s: string, n = 5) => `${s.slice(0, n)}…${s.slice(-n)}`;
export const usd = (cents: number | bigint) =>
  (Number(cents) / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 2 });
export const usdc = (units: bigint, digits = 2) =>
  (Number(units) / 1e7).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
export const toUnits = (text: string) => BigInt(Math.round(Number(text || 0) * 1e7));

export const addr = (a: string) => new Address(a).toScVal();
export const i128 = (v: bigint) => nativeToScVal(v, { type: 'i128' });
export const u64 = (v: bigint | number) => nativeToScVal(BigInt(v), { type: 'u64' });
export const u32 = (v: number) => nativeToScVal(v, { type: 'u32' });
const u256 = (v: string) => nativeToScVal(BigInt(v), { type: 'u256' });

const bytes = (hex: string) =>
  nativeToScVal(Uint8Array.from(hex.match(/../g)!, (b) => parseInt(b, 16)), { type: 'bytes' });
const word = (v: string) => BigInt(v).toString(16).padStart(64, '0');
const struct = (fields: Record<string, xdr.ScVal>) =>
  xdr.ScVal.scvMap(
    Object.keys(fields)
      .sort()
      .map((k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: fields[k] })),
  );

export type Signals = [nullifier: string, issuer: string, borrower: string, minIncome: string, notBefore: string];
export interface Groth16Proof { pi_a: string[]; pi_b: string[][]; pi_c: string[] }

export const claimVal = ([nullifier, issuer, borrower, minIncome, notBefore]: Signals) =>
  struct({
    nullifier: u256(nullifier), issuer: u256(issuer), borrower: u256(borrower),
    min_income: u256(minIncome), not_before: u256(notBefore),
  });
export const proofVal = (p: Groth16Proof) =>
  struct({
    a: bytes(word(p.pi_a[0]) + word(p.pi_a[1])),
    // Hosts take the imaginary part first, snarkjs writes the real part first.
    b: bytes([p.pi_b[0][1], p.pi_b[0][0], p.pi_b[1][1], p.pi_b[1][0]].map(word).join('')),
    c: bytes(word(p.pi_c[0]) + word(p.pi_c[1])),
  });

export async function view<T = any>(contract: string, method: string, ...args: xdr.ScVal[]): Promise<T> {
  const tx = new TransactionBuilder(new Account(Keypair.random().publicKey(), '0'), {
    fee: BASE_FEE, networkPassphrase: PASSPHRASE,
  })
    .addOperation(new Contract(contract).call(method, ...args))
    .setTimeout(60)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(explain(sim.error));
  return scValToNative(sim.result!.retval);
}

const REASONS: Record<number, string> = {
  1: 'Enter an amount above zero.',
  2: 'Choose a term between 1 and 90 days.',
  3: 'The contract rejected this proof.',
  4: 'This proof was made for a different wallet.',
  5: 'This payroll issuer is not accepted.',
  6: 'The payslips are too old. Get new ones.',
  7: 'This salary already backs an open loan. Repay that loan first.',
  8: 'That is more than your proven income allows.',
  9: 'There is no loan with that number.',
  10: 'This loan is already closed.',
  14: 'You do not hold that many shares.',
  15: 'The pool does not have that much free USDC right now. Try a smaller amount.',
};
export function explain(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  const code = text.match(/Error\(Contract, #(\d+)\)/)?.[1];
  if (code && REASONS[Number(code)]) return REASONS[Number(code)];
  if (/NotAllowedError|timed out or was not allowed/.test(text)) return 'The passkey prompt was closed. Try again.';
  if (/resulting balance is not within|balance is not sufficient|#10\b/.test(text)) return 'Not enough USDC in this wallet.';
  return text.split('\n')[0].slice(0, 220);
}

export interface Stats { total_assets: bigint; in_blend: bigint; on_loan: bigint; total_shares: bigint; loans: bigint; fees_earned: bigint }
export interface Loan {
  id: bigint; borrower: string; principal: bigint; principal_due: bigint; fee_due: bigint;
  opened_at: bigint; due_at: bigint; min_income: bigint; nullifier: bigint; status: number;
}
export const getStats = () => view<Stats>(CREDIT, 'stats');
export const getLoan = (id: bigint) => view<Loan>(CREDIT, 'loan', u64(id));
export const getBalance = (address: string) => view<bigint>(USDC, 'balance', addr(address));
export const verify = (s: Signals, p: Groth16Proof) => view<boolean>(CREDIT, 'verify', claimVal(s), proofVal(p));

export async function post<T>(name: string, body: unknown): Promise<T> {
  const response = await fetch(`/api/${name}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(explain(data.error ?? 'Request failed'));
  return data;
}
