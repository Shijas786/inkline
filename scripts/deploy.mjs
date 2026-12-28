// Deploys the credit contract to testnet and seeds it with lender USDC.
// ADMIN_SECRET pays; KEEPER_PUBLIC settles transfers; ISSUER_HASH is the first issuer.
import { readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { Transaction } from '@stellar/stellar-sdk';
import {
  BLEND_POOL, Keypair, Operation, PASSPHRASE, USDC, addr, i128, invoke, send, server, u256, verifyingKey, view,
} from './lib.mjs';
import { Address } from '@stellar/stellar-sdk';

const { ADMIN_SECRET, KEEPER_PUBLIC, ISSUER_HASH } = process.env;
const admin = Keypair.fromSecret(ADMIN_SECRET);
const vk = JSON.parse(readFileSync('web/public/zk/verification_key.json', 'utf8'));
const UNIT = 10_000_000n;

// Blend's own testnet faucet: a half-signed transaction that also opens the
// trustline. It pays each account once, so a later run uses what is left.
const faucet = await fetch(
  `https://ewqw4hx7oa.execute-api.us-east-1.amazonaws.com/getAssets?userId=${admin.publicKey()}`,
);
const claim = new Transaction(await faucet.text(), PASSPHRASE);
claim.sign(admin);
const claimed = await server.sendTransaction(claim);
await server.pollTransaction(claimed.hash, { attempts: 40 });
const balance = await view(USDC, 'balance', addr(admin.publicKey()));
console.log('admin USDC', balance / UNIT);

const wasm = readFileSync('target/wasm32v1-none/release/inkline_credit.wasm');
const upload = await send(admin, Operation.uploadContractWasm({ wasm }));
const created = await send(
  admin,
  Operation.createCustomContract({
    address: new Address(admin.publicKey()),
    wasmHash: Buffer.from(upload.value),
    salt: randomBytes(32),
    constructorArgs: [
      addr(admin.publicKey()),
      addr(KEEPER_PUBLIC),
      addr(USDC),
      addr(BLEND_POOL),
      i128(50n * UNIT),
      verifyingKey(vk),
      u256(ISSUER_HASH),
    ],
  }),
);
const credit = created.value;
console.log('credit', credit, created.hash);

const seed = await invoke(admin, credit, 'deposit', addr(admin.publicKey()), i128((balance * 19n) / 20n));
console.log('deposit', seed.hash);
console.log('stats', await view(credit, 'stats'));

writeFileSync(
  'web/src/deployment.json',
  `${JSON.stringify({ network: 'testnet', credit, usdc: USDC, blendPool: BLEND_POOL, deployTx: created.hash, seedTx: seed.hash }, null, 2)}\n`,
);
