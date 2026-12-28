import { useEffect, useMemo, useState } from 'react';
import { usd, verify, type Groth16Proof, type Signals } from '../chain';
import { savedProof } from '../proof';
import sample from '../sample-proof.json';
import { Button, Problem, Stamp, Tx, useAction } from '../ui';
import { recordCheck } from '../wallet';

const FIELD_P = 21888242871839275222246405745257275088696311157297823662689037894645226208583n;
const LABELS = ['Salary tag', 'Payroll issuer', 'Wallet that gets paid', 'Monthly floor, in cents', 'Payslips newer than'];
const NOTES = [
  'One-way tag of the salary. Changing it would let one salary back two loans.',
  'Hash of the key that signed the payslips.',
  'Hash of the borrower’s address.',
  'What the borrower claims to earn at least.',
  'Unix time.',
];

interface Case { signals: Signals; proof: Groth16Proof }
const FORGERIES: { label: string; apply: (c: Case) => Case }[] = [
  { label: 'Claim $9,000 a month', apply: (c) => ({ ...c, signals: c.signals.with(3, '900000') as Signals }) },
  { label: 'Pay a different wallet', apply: (c) => ({ ...c, signals: c.signals.with(2, (BigInt(c.signals[2]) + 1n).toString()) as Signals }) },
  { label: 'Reuse the salary', apply: (c) => ({ ...c, signals: c.signals.with(0, (BigInt(c.signals[0]) + 1n).toString()) as Signals }) },
  // The mirrored point is still on the curve, so only the pairing check can catch it.
  { label: 'Alter the proof itself', apply: (c) => ({ ...c, proof: { ...c.proof, pi_a: [c.proof.pi_a[0], (FIELD_P - BigInt(c.proof.pi_a[1])).toString(), '1'] } }) },
];

export function Verify() {
  const mine = useMemo(savedProof, []);
  const [source, setSource] = useState<'sample' | 'mine'>(mine ? 'mine' : 'sample');
  const original = useMemo<Case>(() => (source === 'mine' ? mine! : (sample as unknown as Case)), [source, mine]);
  const [state, setState] = useState<Case>(original);
  const [answer, setAnswer] = useState<boolean | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [records, setRecords] = useState<{ hash: string; ok: boolean }[]>([]);
  const { busy, error, run } = useAction();

  useEffect(() => setState(original), [original]);
  useEffect(() => {
    let live = true;
    setAnswer(null);
    setProblem(null);
    const timer = setTimeout(() => {
      if (!state.signals.every((s) => /^\d+$/.test(s))) return setProblem('Every value must be a whole number.');
      verify(state.signals, state.proof).then((a) => live && setAnswer(a), (e) => live && setProblem(e.message));
    }, 350);
    return () => { live = false; clearTimeout(timer); };
  }, [state]);

  const changed = state.signals.map((s, i) => s !== original.signals[i]);
  const proofChanged = state.proof.pi_a[1] !== original.proof.pi_a[1];
  const dirty = proofChanged || changed.some(Boolean);

  return (
    <section className="page verify">
      <h1>Try to forge a proof</h1>
      <p className="lead">This is a real proof and the five public values it is tied to. Change anything. Each edit is sent to the contract on Stellar testnet, and the contract decides.</p>
      <div className="lab">
        <div>
          {mine && (
            <fieldset className="terms"><legend>Proof</legend>
              <label><input type="radio" name="src" checked={source === 'mine'} onChange={() => setSource('mine')} /><span>Yours</span></label>
              <label><input type="radio" name="src" checked={source === 'sample'} onChange={() => setSource('sample')} /><span>A repaid loan’s</span></label>
            </fieldset>
          )}
          <div className="forge" role="group" aria-label="Ready-made forgeries">
            {FORGERIES.map((f) => <button key={f.label} type="button" onClick={() => setState(f.apply(original))}>{f.label}</button>)}
          </div>
          {LABELS.map((label, i) => (
            <label key={label} className={`signal ${changed[i] ? 'changed' : ''}`}>
              <span>{label}{i === 3 && /^\d+$/.test(state.signals[3]) && ` (${usd(BigInt(state.signals[3]))})`}</span>
              <input value={state.signals[i]} inputMode="numeric" spellCheck={false}
                onChange={(e) => setState({ ...state, signals: state.signals.with(i, e.target.value.trim()) as Signals })} />
              <small>{NOTES[i]}</small>
            </label>
          ))}
          <details>
            <summary>{proofChanged ? 'The proof, with one point altered' : 'The proof, 256 bytes'}</summary>
            <code>{[state.proof.pi_a.slice(0, 2), ...state.proof.pi_b.slice(0, 2), state.proof.pi_c.slice(0, 2)].flat().join(' ')}</code>
          </details>
        </div>
        <aside className="verdict" aria-live="polite">
          {answer === null
            ? <div className="stamp wait">{problem ? 'Not readable' : 'Asking Stellar'}</div>
            : <Stamp ok={answer}>{answer ? 'Accepted' : 'Rejected'}</Stamp>}
          <p>
            {problem ?? (answer === null ? 'The contract is running the pairing check.'
              : answer ? 'The values are exactly the ones this proof was made for.'
                : 'The pairing check failed. No loan can be opened with this.')}
          </p>
          <p className="actions">
            <Button busy={busy} disabled={answer === null} onClick={() => run('Recording', async () => {
              const { hash, value } = await recordCheck(state.signals, state.proof);
              setRecords((r) => [{ hash, ok: value }, ...r]);
            })}>Record this check on chain</Button>
            {dirty && !busy && <Button kind="line" onClick={() => setState(original)}>Undo changes</Button>}
          </p>
          <Problem text={error} />
          {records.length > 0 && <ul className="trail">{records.map((r) => <li key={r.hash}>{r.ok ? 'Accepted' : 'Rejected'} <Tx hash={r.hash} /></li>)}</ul>}
        </aside>
      </div>
    </section>
  );
}
