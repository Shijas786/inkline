import { CREDIT, addr, post, view, type Groth16Proof, type Signals } from './chain';

export interface Payslip {
  income: number[]; periodEnd: number; employeeRef: string; issuerAx: string; issuerAy: string;
  sigR8x: string; sigR8y: string; sigS: string;
  /** Known only to this browser. Without it the payslip proves nothing. */
  holderSecret: string;
}
export interface Proven { signals: Signals; proof: Groth16Proof; ms: number }

const PAYSLIP = 'inkline.payslip';
const PROOF = 'inkline.proof';
const EMPLOYEE = 'inkline.employee';

const read = <T,>(key: string): T | null => JSON.parse(localStorage.getItem(key) ?? 'null');
export const savedPayslip = () => read<Payslip>(PAYSLIP);
export const savedProof = () => read<Proven>(PROOF);
/** Drops the payslips but keeps the employee, whose repaid loans raise the limit. */
export function forget() {
  [PAYSLIP, PROOF].forEach((k) => localStorage.removeItem(k));
}

export async function requestPayslip(income: number[]): Promise<Payslip> {
  const { buildPoseidon } = await import('circomlibjs');
  const poseidon = await buildPoseidon();
  const random = crypto.getRandomValues(new Uint8Array(31));
  const holderSecret = BigInt(`0x${Array.from(random, (b) => b.toString(16).padStart(2, '0')).join('')}`);
  const employeeId = localStorage.getItem(EMPLOYEE) ?? crypto.randomUUID();
  localStorage.setItem(EMPLOYEE, employeeId);
  const signed = await post<Omit<Payslip, 'holderSecret'>>('payslip', {
    employeeId, income, holder: poseidon.F.toObject(poseidon([holderSecret])).toString(),
  });
  const payslip = { ...signed, holderSecret: holderSecret.toString() };
  localStorage.setItem(PAYSLIP, JSON.stringify(payslip));
  localStorage.removeItem(PROOF);
  return payslip;
}

export async function prove(payslip: Payslip, wallet: string, minIncome: number): Promise<Proven> {
  const [snarkjs, borrower] = await Promise.all([
    import('snarkjs'),
    view<bigint>(CREDIT, 'borrower_field', addr(wallet)),
  ]);
  const start = performance.now();
  const { proof, publicSignals } = await snarkjs.groth16.fullProve(
    { ...payslip, borrower: borrower.toString(), minIncome, notBefore: payslip.periodEnd - 86_400 },
    '/zk/income.wasm',
    '/zk/income.zkey',
  );
  const proven = { signals: publicSignals, proof, ms: performance.now() - start };
  localStorage.setItem(PROOF, JSON.stringify(proven));
  return proven;
}
