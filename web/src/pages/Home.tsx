import { useEffect, useState } from 'react';
import type { Shared } from '../App';
import { BLEND_POOL, CREDIT, DEPLOY_TX, USDC, contractUrl } from '../chain';
import { Count, Payslip, Stamp, Tx } from '../ui';

export function Home({ stats }: Shared) {
  const [inked, setInked] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setInked(true), 1300);
    return () => clearTimeout(timer);
  }, []);
  return (
    <>
      <section className="hero">
        <div>
          <h1>Borrow on your salary. <span className="hide">Without showing it.</span></h1>
          <p className="lead">
            Your browser proves that every payslip clears a floor you choose. A Stellar contract checks the proof and sends you USDC. No collateral, no seed phrase, no network fee.
          </p>
          <p className="actions">
            <a className="btn ink" href="#/borrow">Borrow USDC</a>
            <a className="btn line" href="#/verify">Try to forge a proof</a>
          </p>
        </div>
        <div className="hero-slip">
          <Payslip income={[412_000, 398_500, 420_000]} inked={inked} floor={inked ? 390_000 : undefined} stamp={inked && <Stamp ok>Proven</Stamp>} />
          <button type="button" className="peek" onClick={() => setInked(!inked)}>{inked ? 'What you see' : 'What the chain sees'}</button>
        </div>
      </section>

      <section className="figures" aria-label="Pool figures">
        <div><b>{stats ? <Count value={Number(stats.total_assets) / 1e7} /> : '…'}</b><span>USDC from lenders</span></div>
        <div><b>{stats ? <Count value={Number(stats.in_blend) / 1e7} /> : '…'}</b><span>earning in Blend now</span></div>
        <div><b>{stats ? <Count value={Number(stats.on_loan) / 1e7} /> : '…'}</b><span>out on loan</span></div>
        <div><b>{stats ? <Count value={Number(stats.loans)} digits={0} /> : '…'}</b><span>loans opened</span></div>
      </section>

      <section className="split">
        <h2>What is inked out, and what is not</h2>
        <div className="cols">
          <div>
            <h3>Never reaches the chain</h3>
            <ul className="inkrows">
              <li>Each month’s salary</li><li>Your employee reference</li><li>The secret that makes the payslip yours</li><li>The issuer’s signature</li>
            </ul>
          </div>
          <div>
            <h3>Public on Stellar</h3>
            <ul className="markrows">
              <li>The floor you chose</li><li>Which issuer signed</li><li>Which wallet gets paid</li><li>A one-way tag that stops double borrowing</li>
            </ul>
          </div>
        </div>
      </section>

      <section className="path">
        <h2>From payslip to repaid</h2>
        <ol>
          <li><h3>Open a wallet with a passkey</h3><p>Face, fingerprint or PIN. The wallet is a smart contract, and a relayer pays every network fee.</p></li>
          <li><h3>Get three payslips signed</h3><p>The payroll desk signs your salaries together with a secret that stays in this browser.</p></li>
          <li><h3>Prove a floor</h3><p>Your device makes a zero-knowledge proof in about a second. The contract checks it with Stellar’s own BN254 functions.</p></li>
          <li><h3>Borrow from Blend</h3><p>Lender money sits in a Blend pool earning interest. Your loan is drawn from it in the same transaction.</p></li>
          <li><h3>Repay to the loan’s own address</h3><p>Every loan has its own W address. You, a friend or an employer can pay it from any wallet.</p></li>
        </ol>
      </section>

      <section className="receipts">
        <h2>Check it yourself</h2>
        <table>
          <tbody>
            <tr><th>Credit contract</th><td><a href={contractUrl(CREDIT)} target="_blank" rel="noreferrer">{CREDIT}</a></td></tr>
            <tr><th>Blend pool</th><td><a href={contractUrl(BLEND_POOL)} target="_blank" rel="noreferrer">{BLEND_POOL}</a></td></tr>
            <tr><th>USDC token</th><td><a href={contractUrl(USDC)} target="_blank" rel="noreferrer">{USDC}</a></td></tr>
            <tr><th>Deployed in</th><td><Tx hash={DEPLOY_TX}>{DEPLOY_TX}</Tx></td></tr>
          </tbody>
        </table>
      </section>
    </>
  );
}
