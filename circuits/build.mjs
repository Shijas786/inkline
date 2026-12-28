// Compiles the circuit and runs the Groth16 setup on the public Hermez phase-1
// file. Writes the browser artefacts to ../web/public/zk.
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import * as snarkjs from 'snarkjs';

const PTAU = 'powersOfTau28_hez_final_14.ptau';
const PTAU_BLAKE2B =
  'eeefbcf7c3803b523c94112023c7ff89558f9b8e0cf5d6cdcba3ade60f168af4a181c9c21774b94fbae6c90411995f7d854d02ebd93fb66043dbb06f17a831c1';

if (!existsSync(PTAU)) {
  const response = await fetch(`https://circom.info/${PTAU}`);
  writeFileSync(PTAU, Buffer.from(await response.arrayBuffer()));
}
const digest = createHash('blake2b512').update(readFileSync(PTAU)).digest('hex');
if (digest !== PTAU_BLAKE2B) throw new Error('The phase-1 file does not match its published hash');

mkdirSync('build', { recursive: true });
execFileSync(
  'circom',
  ['income.circom', '--r1cs', '--wasm', '-l', 'node_modules', '-o', 'build'],
  { stdio: 'inherit' },
);

await snarkjs.zKey.newZKey('build/income.r1cs', PTAU, 'build/income_0.zkey');
await snarkjs.zKey.contribute(
  'build/income_0.zkey',
  'build/income.zkey',
  'inkline',
  randomBytes(64).toString('hex'),
);
const vk = await snarkjs.zKey.exportVerificationKey('build/income.zkey');

const out = '../web/public/zk';
mkdirSync(out, { recursive: true });
copyFileSync('build/income_js/income.wasm', `${out}/income.wasm`);
copyFileSync('build/income.zkey', `${out}/income.zkey`);
writeFileSync(`${out}/verification_key.json`, `${JSON.stringify(vk, null, 1)}\n`);
process.exit(0);
