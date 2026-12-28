// The testnet payroll issuer. It signs the three salaries it is given, together
// with a commitment to a secret that never leaves the employee's browser.
import { createHmac } from 'node:crypto';
import { buildEddsa } from 'circomlibjs';
import { BadRequest, handler, secret } from '../server/env.js';

const FIELD = 21888242871839275222246405745257275088548364400416034343698204186575808495617n;
let ready: ReturnType<typeof buildEddsa> | undefined;

export const POST = handler(async ({ employeeId, income, holder }) => {
  if (typeof employeeId !== 'string' || !/^[\w-]{8,64}$/.test(employeeId)) throw new BadRequest('employeeId is not valid');
  if (!Array.isArray(income) || income.length !== 3) throw new BadRequest('income must list three salaries');
  if (!income.every((v) => Number.isInteger(v) && v >= 10_000 && v <= 10_000_000)) {
    throw new BadRequest('Each salary must be between $100 and $100,000');
  }
  if (typeof holder !== 'string' || !/^\d{1,78}$/.test(holder) || BigInt(holder) >= FIELD) {
    throw new BadRequest('holder is not a field element');
  }

  const eddsa = await (ready ??= buildEddsa());
  const F = eddsa.babyJub.F;
  const key = Buffer.from(secret('ISSUER_KEY'), 'hex');
  // Stable per employee, unguessable without the salt: the source of the nullifier.
  const digest = createHmac('sha256', Buffer.from(secret('EMPLOYEE_SALT'), 'hex')).update(employeeId).digest('hex');
  const employeeRef = BigInt(`0x${digest.slice(0, 62)}`);
  const periodEnd = Math.floor(Date.now() / 1000);

  const message = eddsa.poseidon([...income.map(BigInt), BigInt(periodEnd), employeeRef, BigInt(holder)]);
  const signature = eddsa.signPoseidon(key, message);
  const [ax, ay] = eddsa.prv2pub(key);
  return {
    income,
    periodEnd,
    employeeRef: employeeRef.toString(),
    issuerAx: F.toObject(ax).toString(),
    issuerAy: F.toObject(ay).toString(),
    sigR8x: F.toObject(signature.R8[0]).toString(),
    sigR8y: F.toObject(signature.R8[1]).toString(),
    sigS: signature.S.toString(),
  };
});
