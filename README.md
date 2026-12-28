<h1><img src="web/public/icon.svg" width="34" align="top" alt="" /> Inkline</h1>

**Borrow USDC on your salary without showing your salary.** Your browser proves that each of your last three payslips clears a floor you choose. A Stellar contract checks the proof, draws the loan from Blend and pays your passkey wallet, all in one transaction.

**[Open the app](https://inkline-chi.vercel.app)** · [Try to forge a proof](https://inkline-chi.vercel.app/#/verify) · [Contract on testnet](https://stellar.expert/explorer/testnet/contract/CCK4BLWD35XYRPJX32RT365V7VZOAO2LLVB3XNWPCUNXWEWJXXUF44ZT)

![A loan in the app: the payslip is inked out except for the proven floor, next to the loan's own repayment address](docs/loan.png)

## Try it in two minutes

You need a browser with passkeys. You do not need a wallet extension, XLM or test USDC.

1. Open [Borrow](https://inkline-chi.vercel.app/#/borrow) and create a wallet with your fingerprint, face or PIN.
2. Enter any three salaries. The testnet payroll desk signs them.
3. Pick a floor and make the proof. It takes about a second on a laptop.
4. Borrow. Your wallet receives the USDC and the page shows the transaction.
5. Repay with your passkey, or send USDC to the loan's own `W…` address.
6. Open [Verify](https://inkline-chi.vercel.app/#/verify), claim $9,000 a month with the same proof, and record the rejection on chain.

## Who it is for

People with steady pay and no crypto to lock up. Most on-chain credit asks for more collateral than the loan is worth, which rules out anyone who needs the money. The usual alternative is to upload payslips to a lender, who then keeps them. Inkline gives the lender the one fact that matters, "earns at least this much", and nothing else.

## What each side learns

| | You | Payroll issuer | Lenders and the chain |
|---|---|---|---|
| Each month's salary | yes | yes | **no** |
| The floor you proved | yes | on chain | yes |
| Your wallet address | yes | not told | yes |
| Whether this salary already backs a loan | yes | see [limits](#security-and-limits) | yes, through a one-way tag |

## How it works

```mermaid
sequenceDiagram
    participant P as Payroll issuer
    participant B as Your browser
    participant R as OpenZeppelin Relayer
    participant C as Inkline contract
    participant L as Blend USDC pool
    B->>P: three salaries + hash of a local secret
    P-->>B: EdDSA signature (BabyJubJub)
    B->>B: Groth16 proof: signature valid, every month ≥ floor, fresh
    B->>R: borrow(amount, claim, proof), signed by passkey
    R->>C: submits and pays the fee
    C->>C: BN254 pairing check, issuer, age, reuse, limit
    C->>L: withdraw to borrower
    L-->>B: USDC
    B->>C: USDC to the loan's W address
    C->>L: supply back, plus the fee
```

**The proof.** [`income.circom`](circuits/income.circom) has 10,929 constraints. It checks the issuer's signature over the salaries, compares each month with the floor, and outputs a *nullifier*: a tag that is the same every time one salary is used and cannot be traced back to it. The payout wallet is a public input, so a copied proof cannot pay anyone else.

**The contract.** [`contracts/credit`](contracts/credit/src/lib.rs) verifies the proof itself with Stellar's BN254 host functions. One check costs about 29 million instructions, and a full borrow about 34 million.

**The money.** Lender deposits are supplied to Blend and earn there while idle. A loan is a Blend withdrawal sent straight to the borrower. A repayment is supplied back in the same call.

**Limits and fees.** A first loan can reach 30% of the proven monthly floor. Each repaid loan adds 10 points, up to 60%. The fee is 1% per 30 days. Testnet loans are capped at 50 USDC so the pool lasts.

### Where Stellar does the work

| Feature | Used for | Code |
|---|---|---|
| Protocol 25 and 26 BN254 functions (`pairing_check`, `g1_msm`) | Verifying the income proof inside the lending contract | [`groth16.rs`](contracts/credit/src/groth16.rs) |
| Protocol 30 muxed contract addresses | One `W…` repayment address per loan, built by the contract | [`strkey.rs`](contracts/credit/src/strkey.rs) |
| Smart Account Kit | Passkey wallets with no seed phrase | [`wallet.ts`](web/src/wallet.ts) |
| OpenZeppelin Relayer Channels | Users never hold XLM | [`relay.ts`](web/api/relay.ts) |
| Blend v2 | Yield on idle deposits, liquidity for loans | [`blend.rs`](contracts/credit/src/blend.rs) |

### Paying a `W…` address

A token transfer does not call the contract that receives it. So a keeper ([`settle.ts`](web/api/settle.ts)) reads the transfer event, finds the loan number in `to_muxed_id`, and calls `settle`. The contract accepts a settlement only if that USDC has really arrived and has not been credited yet, and only once per transfer. Anything paid above what is owed stays uncredited until the admin refunds it. A daily run picks up transfers nobody checked for. The `repay` button does everything in one call and needs no keeper.

## Verify every claim

| Claim | Transaction or command |
|---|---|
| Contract deployed | [`e06cf3d7…`](https://stellar.expert/explorer/testnet/tx/e06cf3d7f1a4afae0b3d1e3377ee036d2ec66d2d634fab0dd277e84c7d1c37ea) |
| Lender USDC supplied to Blend | [`6164d357…`](https://stellar.expert/explorer/testnet/tx/6164d357fdb69e771c0a043ec3a5544f0c31b829e7522ce999c7490d02555b6c) |
| Real proof accepted on chain | [`3fb15c3f…`](https://stellar.expert/explorer/testnet/tx/3fb15c3fd9e4c50127b9f93f959a0b8545a4e96166beb892f29601e7578d2f0a) |
| Same proof, forged income, rejected | [`28c75ef2…`](https://stellar.expert/explorer/testnet/tx/28c75ef2d56113dac13be994229d74cb3f8b6de1829863dcc56a534688b939d5) |
| Loan paid out of Blend after the proof check | [`52fecdb4…`](https://stellar.expert/explorer/testnet/tx/52fecdb4d1861b26ba2bcb3a9955ba7d1fa8622e41d326d8d589f7743297f171) |
| Someone else pays the loan's `W…` address | [`076e5877…`](https://stellar.expert/explorer/testnet/tx/076e5877770254cc2dc1853dfba199781ef3f2d7f233239e60822d15ac4ec4c0) |
| That transfer closes the loan | [`5c85e38a…`](https://stellar.expert/explorer/testnet/tx/5c85e38abfeeb25768f83a099a137e47ca5c8af33a946c4021d4fc400dede9ab) |
| Forged signals, reuse, wrong wallet, stale payslips, default | `cargo test` |
| Low, edited or stolen payslips cannot be proven | `cd circuits && npm test` |

| Testnet contract | ID |
|---|---|
| Inkline credit | `CCK4BLWD35XYRPJX32RT365V7VZOAO2LLVB3XNWPCUNXWEWJXXUF44ZT` |
| Blend pool | `CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF` |
| USDC | `CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU` |

![The Verify page: a proof with one point altered, rejected by the contract](docs/verify.png)

## Run it

Needs Node 22.12 or later. The contract and circuit steps also need Rust with the `wasm32v1-none` target, [Stellar CLI 30](https://developers.stellar.org/docs/tools/cli) and [Circom 2.2](https://docs.circom.io/getting-started/installation/).

```bash
git clone https://github.com/Shijas786/inkline && cd inkline/web
npm install
cp .env.example .env.local     # fill in the six server keys
set -a && . ./.env.local && set +a
npm run dev                    # http://localhost:5173
```

Reading the chain, the Loans page and the Verify page work without any keys. The six keys are for signing payslips, sponsoring fees, sending starter USDC, recording proof checks and settling transfers. [`.env.example`](web/.env.example) says what each one is.

Your own deployment, from the repository root:

```bash
npm install && (cd circuits && npm install && npm run build)   # new proving key
stellar contract build
ADMIN_SECRET=S… KEEPER_PUBLIC=G… ISSUER_HASH=… npm run deploy  # writes web/src/deployment.json
ADMIN_SECRET=S… KEEPER_SECRET=S… ISSUER_KEY=… npm run e2e      # full loan on testnet
```

`ISSUER_HASH` is the Poseidon hash of the issuer's public key, `Poseidon(Ax, Ay)`.

```
circuits/          the income circuit, its setup script and tests
contracts/credit/  the lending contract and its tests
scripts/           deploy and a full testnet run
web/src/           the app
web/api/           payroll desk, relayer proxy, keeper, starter USDC
```

## Security and limits

This is testnet software and has not been audited.

- **The payroll desk signs any salary you type**, so that anyone can test. A real launch needs issuers who know the salary, such as payroll providers. The contract keeps a list of accepted issuers, and the admin controls it.
- **The payroll issuer can recognise its own employees' tags.** It knows the reference behind each tag, so it can tell that an employee borrowed. Lenders and the public cannot.
- **The proving key had one contributor** on top of the public Hermez phase 1. Mainnet needs a multi-party ceremony, because whoever ran a single-party setup could forge proofs.
- **Loans have no collateral.** If a borrower defaults, lenders share the loss. The salary's tag is then blocked for good.
- **The keeper can delay a plain transfer or credit it to the wrong loan. It cannot send funds anywhere or invent them.** `repay` avoids the keeper.
- **The admin can add issuers, change the loan cap and refund uncredited USDC.** It cannot touch lender deposits in Blend directly, but an issuer it adds could sign false salaries.
- **A withdrawal or loan larger than the pool's free USDC is refused**, never paid in part. Withdrawing everything can mean waiting for open loans.

## License

[MIT](LICENSE)
