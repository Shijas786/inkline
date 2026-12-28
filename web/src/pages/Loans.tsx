import { useEffect, useState } from 'react';
import type { Shared } from '../App';
import { CREDIT, contractUrl, getLoan, short, usd, usdc, type Loan } from '../chain';

const SHOWN = 25;
const STATUS = ['Open', 'Repaid', 'Defaulted'];

export function Loans({ stats }: Shared) {
  const [loans, setLoans] = useState<Loan[] | null>(null);
  const count = stats ? Number(stats.loans) : null;
  useEffect(() => {
    if (count === null) return;
    const ids = Array.from({ length: Math.min(count, SHOWN) }, (_, i) => BigInt(count - i));
    Promise.all(ids.map(getLoan)).then(setLoans, console.error);
  }, [count, stats?.on_loan]);
  return (
    <section className="page">
      <h1>Every loan, and all that is known about it</h1>
      <p className="lead">Read from the <a href={contractUrl(CREDIT)} target="_blank" rel="noreferrer">contract</a> just now. The borrower’s actual salary is not in this table because it is not on the chain.</p>
      {!loans ? <p className="hint">Reading loans…</p> : loans.length === 0 ? <p>No loans yet. <a href="#/borrow">Open the first one.</a></p> : (
        <div className="scroll">
          <table className="ledger">
            <thead><tr><th>Loan</th><th>Status</th><th>Borrower</th><th>Proven floor</th><th>Real salary</th><th>Borrowed</th><th>Still owed</th><th>Due</th></tr></thead>
            <tbody>
              {loans.map((l) => (
                <tr key={l.id.toString()}>
                  <td>{l.id.toString()}</td>
                  <td className={`s${l.status}`}>{STATUS[l.status]}</td>
                  <td>{short(l.borrower)}</td>
                  <td><mark>{usd(l.min_income)}</mark></td>
                  <td><span className="black" aria-label="hidden" /></td>
                  <td>{usdc(l.principal)}</td>
                  <td>{l.status === 0 ? usdc(l.principal_due + l.fee_due) : '0.00'}</td>
                  <td>{new Date(Number(l.due_at) * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
