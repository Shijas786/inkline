// Runs the whole loan life on testnet with fresh accounts and prints every
// transaction: prove, tamper, borrow, repay through the W address.
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { Asset } from '@stellar/stellar-sdk';
import { buildEddsa } from 'circomlibjs';
import * as snarkjs from 'snarkjs';
import {
  Keypair, Operation, USDC, addr, claimVal, i128, invoke, proofVal, send, server, u32, u64, view,
} from './lib.mjs';
import { nativeToScVal } from '@stellar/stellar-sdk';

const { credit } = JSON.parse(readFileSync('web/src/deployment.json', 'utf8'));
const { ISSUER_KEY, KEEPER_SECRET, ADMIN_SECRET } = process.env;
const admin = Keypair.fromSecret(ADMIN_SECRET);
const keeper = Keypair.fromSecret(KEEPER_SECRET);
const UNIT = 10_000_000n;

const eddsa = await buildEddsa();
const F = eddsa.babyJub.F;
const hash = (inputs) => F.toObject(eddsa.poseidon(inputs));
const field = () => BigInt(`0x${randomBytes(31).toString('hex')}`);
const show = (label, r) => console.log(label.padEnd(34), r.hash, `${r.instructions} instructions, fee ${r.fee}`);

const borrower = Keypair.random();
await server.requestAirdrop(borrower.publicKey());
const [code, issuerAddress] = (await view(USDC, 'name')).split(':');
await send(borrower, Operation.changeTrust({ asset: new Asset(code, issuerAddress) })).catch(async (e) => {
  // Classic operations cannot be simulated, so send this one directly.
  const { TransactionBuilder, Networks, BASE_FEE } = await import('@stellar/stellar-sdk');
  const account = await server.getAccount(borrower.publicKey());
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.changeTrust({ asset: new Asset(code, issuerAddress) }))
    .setTimeout(60)
    .build();
  tx.sign(borrower);
  await server.pollTransaction((await server.sendTransaction(tx)).hash, { attempts: 40 });
});

const key = Buffer.from(ISSUER_KEY, 'hex');
const [ax, ay] = eddsa.prv2pub(key);
const now = BigInt(Math.floor(Date.now() / 1000));
const holderSecret = field();
const employeeRef = field();
const income = [412_000n, 398_500n, 420_000n];
const message = eddsa.poseidon([...income, now, employeeRef, hash([holderSecret])]);
const sig = eddsa.signPoseidon(key, message);

const { proof, publicSignals } = await snarkjs.groth16.fullProve(
  {
    income, periodEnd: now, employeeRef, holderSecret,
    issuerAx: F.toObject(ax), issuerAy: F.toObject(ay),
    sigR8x: F.toObject(sig.R8[0]), sigR8y: F.toObject(sig.R8[1]), sigS: sig.S,
    borrower: await view(credit, 'borrower_field', addr(borrower.publicKey())),
    minIncome: 390_000n,
    notBefore: now - 40n * 86_400n,
  },
  'web/public/zk/income.wasm',
  'web/public/zk/income.zkey',
);

const good = await invoke(borrower, credit, 'check_proof', claimVal(publicSignals), proofVal(proof));
show(`proof accepted: ${good.value}`, good);
const forged = [...publicSignals];
forged[3] = '900000';
const bad = await invoke(borrower, credit, 'check_proof', claimVal(forged), proofVal(proof));
show(`forged income accepted: ${bad.value}`, bad);
if (!good.value || bad.value) throw new Error('verifier gave the wrong answer');

if (process.argv.includes('--save-sample')) {
  writeFileSync('web/src/sample-proof.json', `${JSON.stringify({ signals: publicSignals, proof }, null, 1)}\n`);
}

const borrow = () =>
  invoke(borrower, credit, 'borrow', addr(borrower.publicKey()), i128(20n * UNIT), u32(30), claimVal(publicSignals), proofVal(proof));
const loan = await borrow();
show(`borrowed 20 USDC, loan ${loan.value}`, loan);
await borrow().then(
  () => { throw new Error('the same salary backed two loans'); },
  (e) => console.log('second loan on the same salary    refused', e.message.match(/#\d+/)?.[0]),
);

const { StrKey } = await import('@stellar/stellar-sdk');
const tail = Buffer.alloc(8);
tail.writeBigUInt64BE(loan.value);
const muxed = StrKey.encodeMuxedContract(Buffer.concat([StrKey.decodeContract(credit), tail]));
console.log('repayment address                 ', muxed);
const onChain = await view(credit, 'repayment_address', u64(loan.value));
if (onChain !== muxed) throw new Error(`contract says ${onChain}`);

const part = await invoke(borrower, credit, 'repay', addr(borrower.publicKey()), u64(loan.value), i128(5n * UNIT));
show(`repaid 5, still owed ${part.value}`, part);
// Someone else, here the lender account, pays the rest with a plain token transfer.
const transfer = await invoke(admin, USDC, 'transfer', addr(admin.publicKey()), addr(muxed), i128(part.value));
show('plain transfer to the W address', transfer);
const settled = await invoke(
  keeper, credit, 'settle', u64(loan.value), i128(part.value),
  nativeToScVal(Buffer.from(transfer.hash, 'hex'), { type: 'bytes' }),
);
show(`settled, still owed ${settled.value}`, settled);
console.log('stats', await view(credit, 'stats'));
process.exit(0);
