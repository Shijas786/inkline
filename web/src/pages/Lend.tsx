import { useEffect, useState } from 'react';
import type { Shared } from '../App';
import { BLEND_POOL, CREDIT, USDC, addr, contractUrl, i128, toUnits, usdc, view } from '../chain';
import { Button, Problem, Tx, Waiting, useAction } from '../ui';
import { call } from '../wallet';

export function Lend({ wallet, balance, stats, refresh }: Shared) {
  const [shares, setShares] = useState(0n);
  const [rate, setRate] = useState<number | null>(null);
  const [amount, setAmount] = useState('1');
  const [last, setLast] = useState<{ text: string; hash: string } | null>(null);
  const { busy, error, run } = useAction();
  useEffect(() => { if (wallet) view<bigint>(CREDIT, 'shares', addr(wallet)).then(setShares, console.error); }, [wallet, stats]);
  useEffect(() => {
    view<any>(BLEND_POOL, 'get_reserve', addr(USDC)).then((r) => {
      const used = (Number(r.data.d_supply) * Number(r.data.d_rate)) / (Number(r.data.b_supply) * Number(r.data.b_rate));
      setRate(used * 100);
    }, console.error);
  }, []);

  const worth = stats && stats.total_shares > 0n ? (shares * (stats.total_assets + 1000n)) / (stats.total_shares + 1000n) : 0n;
  const units = toUnits(amount);
  const lent = stats && stats.total_assets > 0n ? (Number(stats.on_loan) / Number(stats.total_assets)) * 100 : 0;
  const deposit = () => run('Depositing', async () => {
    const { hash } = await call(CREDIT, 'deposit', [addr(wallet!), i128(units)]);
    setLast({ text: `Deposited ${usdc(units)} USDC`, hash });
    await refresh();
  });
  const withdraw = () => run('Withdrawing', async () => {
    const { hash, value } = await call(CREDIT, 'withdraw', [addr(wallet!), i128(shares)]);
    setLast({ text: `Withdrew ${usdc(value)} USDC`, hash });
    await refresh();
  });

  return (
    <section className="page lend">
      <h1>Lend to people whose income is proven</h1>
      <p className="lead">Your USDC goes straight into a Blend pool and earns there. When a borrower’s proof passes, their loan is drawn from it, and their fee comes back to you.</p>
      <div className="bar" role="img" aria-label={`${lent.toFixed(1)} percent of the pool is on loan`}>
        <span style={{ width: `${Math.max(lent, stats && stats.on_loan > 0n ? 1.5 : 0)}%` }} />
      </div>
      <dl className="sum wide">
        <div><dt>In Blend</dt><dd>{stats ? usdc(stats.in_blend) : '…'} USDC</dd></div>
        <div><dt>On loan</dt><dd>{stats ? usdc(stats.on_loan) : '…'} USDC</dd></div>
        <div><dt>Loan fees earned</dt><dd>{stats ? usdc(stats.fees_earned) : '…'} USDC</dd></div>
        <div><dt><a href={contractUrl(BLEND_POOL)} target="_blank" rel="noreferrer">Blend pool</a> in use</dt><dd>{rate === null ? '…' : `${rate.toFixed(1)}%`}</dd></div>
      </dl>
      {wallet ? (
        <div className="panel">
          <h2>Your deposit: {usdc(worth)} USDC</h2>
          <label>Amount<span className="money big"><input type="number" min="0.1" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /><i>USDC</i></span></label>
          <p className="hint">Wallet balance: {balance === null ? '…' : usdc(balance)} USDC</p>
          <p className="actions">
            <Button onClick={deposit} busy={busy} disabled={units <= 0n || (balance !== null && units > balance)}>Deposit</Button>
            {!busy && <Button kind="line" onClick={withdraw} disabled={shares === 0n}>Withdraw everything</Button>}
          </p>
          {last && <p className="hint">{last.text} in <Tx hash={last.hash} /></p>}
          <Waiting on={busy} />
          <Problem text={error} />
        </div>
      ) : (
        <p className="actions"><a className="btn ink" href="#/borrow">Open a wallet first</a></p>
      )}
      <p className="hint">Loans have no collateral. If a borrower defaults, lenders share the loss, and that salary can never borrow here again.</p>
    </section>
  );
}
