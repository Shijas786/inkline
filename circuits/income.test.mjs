import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { buildEddsa } from 'circomlibjs';
import * as snarkjs from 'snarkjs';

const ZK = '../web/public/zk';
const vk = JSON.parse(readFileSync(`${ZK}/verification_key.json`, 'utf8'));
const eddsa = await buildEddsa();
const F = eddsa.babyJub.F;
const hash = (inputs) => F.toObject(eddsa.poseidon(inputs));

const issuerKey = Buffer.alloc(32, 7);
const PERIOD_END = 1_798_000_000n;

function statement(overrides = {}) {
  const s = {
    income: [320_000n, 335_000n, 318_500n],
    periodEnd: PERIOD_END,
    employeeRef: 123456789n,
    holderSecret: 987654321n,
    borrower: 42n,
    minIncome: 300_000n,
    notBefore: PERIOD_END - 1000n,
    ...overrides,
  };
  const message = eddsa.poseidon([...s.income, s.periodEnd, s.employeeRef, hash([s.holderSecret])]);
  const [ax, ay] = eddsa.prv2pub(issuerKey);
  const sig = eddsa.signPoseidon(issuerKey, message);
  return {
    ...s,
    issuerAx: F.toObject(ax),
    issuerAy: F.toObject(ay),
    sigR8x: F.toObject(sig.R8[0]),
    sigR8y: F.toObject(sig.R8[1]),
    sigS: sig.S,
  };
}

const prove = (input) =>
  snarkjs.groth16.fullProve(input, `${ZK}/income.wasm`, `${ZK}/income.zkey`, undefined, undefined, { singleThread: true });

test('a signed statement above the floor proves, and signals are in contract order', async () => {
  const input = statement();
  const { proof, publicSignals } = await prove(input);
  assert.equal(await snarkjs.groth16.verify(vk, publicSignals, proof), true);
  assert.deepEqual(publicSignals.map(BigInt), [
    hash([input.employeeRef, input.issuerAx]),
    hash([input.issuerAx, input.issuerAy]),
    input.borrower,
    input.minIncome,
    input.notBefore,
  ]);
  if (process.env.WRITE_FIXTURE) {
    writeFileSync('../contracts/credit/fixtures/proof.json', `${JSON.stringify({ proof, publicSignals }, null, 1)}\n`);
  }
});

test('changing any public signal breaks the proof', async () => {
  const { proof, publicSignals } = await prove(statement());
  for (let i = 0; i < publicSignals.length; i++) {
    const changed = [...publicSignals];
    changed[i] = (BigInt(changed[i]) + 1n).toString();
    assert.equal(await snarkjs.groth16.verify(vk, changed, proof), false, `signal ${i}`);
  }
});

test('one salary below the floor cannot be proven', async () => {
  await assert.rejects(prove(statement({ income: [320_000n, 299_999n, 318_500n] })));
});

test('a salary edited after signing cannot be proven', async () => {
  const input = statement();
  await assert.rejects(prove({ ...input, income: [900_000n, 900_000n, 900_000n] }));
});

test('a statement is useless without its holder secret', async () => {
  await assert.rejects(prove({ ...statement(), holderSecret: 1n }));
});

test('an old statement cannot be proven as fresh', async () => {
  await assert.rejects(prove(statement({ notBefore: PERIOD_END + 1n })));
});
