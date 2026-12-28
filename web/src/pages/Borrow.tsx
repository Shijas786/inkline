import QRCode from 'qrcode';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Shared } from '../App';
import { CREDIT, USDC, addr, claimVal, getLoan, i128, post, proofVal, short, toUnits, u32, u64, usd, usdc, view, type Loan } from '../chain';
import { forget, prove, requestPayslip, savedPayslip, savedProof } from '../proof';
import { Button, Copy, Payslip, Problem, Stamp, Tx, Waiting, useAction } from '../ui';
import { call, createWallet, restoreWallet } from '../wallet';

const STEPS = ['Wallet', 'Payslips', 'Proof', 'Loan', 'Repay'];

export function Borrow({ wallet, setWallet, balance, refresh }: Shared) {
  const [payslip, setPayslip] = useState(savedPayslip);
  const [proven, setProven] = useState(savedProof);
  const [loan, setLoan] = useState<Loan | null>(null);
  const [closed, setClosed] = useState<string | null>(null);
  const [borrowTx, setBorrowTx] = useState<string | null>(null);

  const loadLoan = useCallback(async () => {
    if (!wallet) return;
    const ids = await view<bigint[]>(CREDIT, 'loans_of', addr(wallet));
    const last = ids.at(-1);
    if (last !== undefined) {
      const l = await getLoan(last);
      setLoan(l.status === 0 ? l : null);
      return l;
    }
  }, [wallet]);
  useEffect(() => { loadLoan().catch(console.error); }, [loadLoan]);

  // A proof names one wallet, so a proof made for another wallet is no use here.
  const [usable, setUsable] = useState(false);
  useEffect(() => {
    setUsable(false);
    if (!wallet || !proven) return;
    view<bigint>(CREDIT, 'borrower_field', addr(wallet)).then((f) => setUsable(f.toString() === proven.signals[2]), console.error);
  }, [wallet, proven]);

  const step = loan ? 4 : !wallet ? 0 : !payslip ? 1 : !(proven && usable) ? 2 : 3;
  const floor = proven && usable ? Number(proven.signals[3]) : undefined;
  const restart = () => { forget(); setPayslip(null); setProven(null); setClosed(null); };

  return (
    <section className="desk">
      <div className="desk-slip">
        <Payslip
          income={payslip?.income ?? null}
          periodEnd={payslip?.periodEnd}
          inked={!!floor}
          floor={floor}
          stamp={floor ? <Stamp ok>{loan ? `Loan ${loan.id}` : 'Proven'}</Stamp> : undefined}
          foot={floor ? 'Black never reaches the chain or your lenders. Yellow is what they learn.' : payslip ? 'Stored in this browser only.' : undefined}
        />
        {payslip && !loan && <button type="button" className="peek" onClick={restart}>Start over with new payslips</button>}
      </div>
      <div className="desk-step">
        <ol className="steps" aria-label="Progress">
          {STEPS.map((s, i) => <li key={s} className={i < step ? 'done' : i === step ? 'now' : ''} aria-current={i === step ? 'step' : undefined}>{s}</li>)}
        </ol>
        {closed && !loan && (
          <div className="notice"><b>Loan repaid</b> in <Tx hash={closed} />. Each repaid loan raises your limit, up to the testnet cap. The same proof works for the next one.</div>
        )}
        {step === 0 && <WalletStep setWallet={setWallet} refresh={refresh} />}
        {step === 1 && <PayslipStep onDone={(p) => { setProven(null); setPayslip(p); }} />}
        {step === 2 && payslip && wallet && <ProofStep payslip={payslip} wallet={wallet} onDone={setProven} />}
        {step === 3 && proven && wallet && (
          <LoanStep proven={proven} wallet={wallet} onDone={async (hash) => { setBorrowTx(hash); setClosed(null); await Promise.all([loadLoan(), refresh()]); }} />
        )}
        {step === 4 && loan && wallet && (
          <RepayStep
            loan={loan} wallet={wallet} balance={balance} borrowTx={borrowTx} refresh={refresh}
            onChange={async (hash) => { const l = await loadLoan(); await refresh(); if (hash && l?.status === 1) { setClosed(hash); setBorrowTx(null); } }}
          />
        )}
      </div>
    </section>
  );
}

function WalletStep({ setWallet, refresh }: Pick<Shared, 'setWallet' | 'refresh'>) {
  const { busy, error, run } = useAction();
  const open = () => run('Opening your wallet', async () => {
    const id = await createWallet();
    await post('claim', { address: id }).catch(console.error);
    setWallet(id);
    await refresh();
  });
  const back = () => run('Looking for your wallet', async () => {
    const id = await restoreWallet(true);
    if (id) setWallet(id);
  });
  return (
    <>
      <h1>Open a wallet</h1>
      <p>Your device creates a passkey, and that passkey controls a new smart wallet on Stellar. There is no seed phrase, and you never need XLM. We add 2 test USDC to cover the loan fee.</p>
      <p className="actions">
        <Button onClick={open} busy={busy}>Create with a passkey</Button>
        {!busy && <Button kind="line" onClick={back}>I already have one</Button>}
      </p>
      <Waiting on={busy} />
      <Problem text={error} />
    </>
  );
}

function PayslipStep({ onDone }: { onDone: (p: Awaited<ReturnType<typeof requestPayslip>>) => void }) {
  const [income, setIncome] = useState(['4120', '3985', '4200']);
  const { busy, error, run } = useAction();
  const months = [2, 1, 0].map((b) => new Date(new Date().getFullYear(), new Date().getMonth() - b, 1).toLocaleDateString('en-US', { month: 'long' }));
  return (
    <form onSubmit={(e) => { e.preventDefault(); run('Signing', async () => onDone(await requestPayslip(income.map((v) => Math.round(Number(v) * 100))))); }}>
      <h1>Get your payslips signed</h1>
      <p>On testnet the payroll desk signs whatever salaries you enter, so you can try any case. On mainnet this would be your employer’s payroll provider.</p>
      <div className="fields">
        {months.map((m, i) => (
          <label key={m}>{m}
            <span className="money"><i>$</i><input inputMode="decimal" type="number" min={100} max={100000} step="0.01" required value={income[i]}
              onChange={(e) => setIncome(income.map((v, j) => (j === i ? e.target.value : v)))} /></span>
          </label>
        ))}
      </div>
      <p className="actions"><Button type="submit" busy={busy}>Sign my payslips</Button></p>
      <Problem text={error} />
    </form>
  );
}

function ProofStep({ payslip, wallet, onDone }: { payslip: NonNullable<ReturnType<typeof savedPayslip>>; wallet: string; onDone: (p: any) => void }) {
  const lowest = Math.min(...payslip.income);
  const [floor, setFloor] = useState(() => String(Math.floor(lowest / 10_000) * 100 || Math.floor(lowest / 100)));
  const { busy, error, run } = useAction();
  const cents = Math.round(Number(floor) * 100);
  const tooHigh = cents > lowest;
  return (
    <form onSubmit={(e) => { e.preventDefault(); run('Proving on this device', async () => onDone(await prove(payslip, wallet, cents))); }}>
      <h1>Choose what to reveal</h1>
      <p>The proof says one thing: every one of the three months is at least this much. A lower floor tells the world less. A higher floor lets you borrow more.</p>
      <label>Monthly floor
        <span className="money big"><i>$</i><input type="number" min={1} step="1" required value={floor} onChange={(e) => setFloor(e.target.value)} aria-describedby="floor-note" /></span>
      </label>
      <p id="floor-note" className={tooHigh ? 'problem' : 'hint'}>
        {tooHigh ? `Your lowest month is ${usd(lowest)}, so this cannot be proven.` : 'The proof is made here, and your salaries are not sent anywhere. The first one downloads 9 MB of proving files.'}
      </p>
      <p className="actions"><Button type="submit" busy={busy} disabled={tooHigh || !cents}>Make the proof</Button></p>
      <Problem text={error} />
    </form>
  );
}

function LoanStep({ proven, wallet, onDone }: { proven: NonNullable<ReturnType<typeof savedProof>>; wallet: string; onDone: (hash: string) => Promise<void> }) {
  const [limit, setLimit] = useState<bigint | null>(null);
  const [amount, setAmount] = useState('20');
  const [days, setDays] = useState(30);
  const { busy, error, run } = useAction();
  useEffect(() => {
    (async () => {
      const { nativeToScVal } = await import('@stellar/stellar-sdk');
      const record = await view<{ repaid: number }>(CREDIT, 'record', nativeToScVal(BigInt(proven.signals[0]), { type: 'u256' }));
      setLimit(await view<bigint>(CREDIT, 'credit_limit', u64(BigInt(proven.signals[3])), u32(record.repaid)));
    })().catch(console.error);
  }, [proven]);
  const units = toUnits(amount);
  const fee = (units * 100n * BigInt(Math.ceil(days / 30)) + 9_999n) / 10_000n;
  const over = limit !== null && units > limit;
  return (
    <form onSubmit={(e) => {
      e.preventDefault();
      run('Checking the proof and paying out', async () => {
        const { hash } = await call(CREDIT, 'borrow', [addr(wallet), i128(units), u32(days), claimVal(proven.signals), proofVal(proven.proof)]);
        await onDone(hash);
      });
    }}>
      <h1>Borrow USDC</h1>
      <p>Made in {(proven.ms / 1000).toFixed(1)} seconds on this device. When you sign, the contract checks the proof and pays you in one transaction, or does nothing at all.</p>
      <label>Amount
        <span className="money big"><input type="number" min="1" step="0.01" required value={amount} onChange={(e) => setAmount(e.target.value)} aria-describedby="limit-note" /><i>USDC</i></span>
      </label>
      <p id="limit-note" className={over ? 'problem' : 'hint'}>
        {limit === null ? 'Reading your limit…' : `You can borrow up to ${usdc(limit)} USDC.`} Testnet loans are capped at 50 USDC so the pool lasts for everyone.
      </p>
      <fieldset className="terms"><legend>Term</legend>
        {[30, 60, 90].map((d) => <label key={d}><input type="radio" name="term" checked={days === d} onChange={() => setDays(d)} /><span>{d} days</span></label>)}
      </fieldset>
      <dl className="sum"><div><dt>Fee, 1% per 30 days</dt><dd>{usdc(fee)} USDC</dd></div><div><dt>You repay</dt><dd>{usdc(units + fee)} USDC</dd></div></dl>
      <p className="actions"><Button type="submit" busy={busy} disabled={over || units <= 0n}>Borrow with passkey</Button></p>
      <Waiting on={busy} />
      <Problem text={error} />
    </form>
  );
}

function RepayStep({ loan, wallet, balance, borrowTx, onChange }: {
  loan: Loan; wallet: string; balance: bigint | null; borrowTx: string | null; refresh: () => Promise<void>; onChange: (hash?: string) => Promise<void>;
}) {
  const owed = loan.principal_due + loan.fee_due;
  const [address, setAddress] = useState<string | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [amount, setAmount] = useState(() => (Number(owed) / 1e7).toString());
  const [trail, setTrail] = useState<{ label: string; hash: string }[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const pay = useAction();
  const watch = useAction();
  const due = useMemo(() => new Date(Number(loan.due_at) * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }), [loan]);
  useEffect(() => { setAmount((Number(owed) / 1e7).toString()); }, [owed]);
  useEffect(() => {
    view<string>(CREDIT, 'repayment_address', u64(loan.id)).then(async (a) => {
      setAddress(a);
      setQr(await QRCode.toString(a, { type: 'svg', margin: 0, color: { dark: '#0e1320', light: '#0000' } }));
    }, console.error);
  }, [loan.id]);

  const units = toUnits(amount);
  const short_ = balance !== null && units > balance;
  const repay = () => pay.run('Repaying', async () => {
    const { hash } = await call(CREDIT, 'repay', [addr(wallet), u64(loan.id), i128(units)]);
    setTrail((t) => [...t, { label: 'Payment received', hash }]);
    await onChange(hash);
  });
  const settle = async () => {
    const { settled } = await post<{ settled: { transfer: string; settlement: string; amount: string }[] }>('settle', { loanId: loan.id.toString() });
    setTrail((t) => [...t, ...settled.map((s) => ({ label: `Credited ${usdc(BigInt(s.amount))}`, hash: s.settlement }))]);
    setNote(settled.length ? null : 'No new transfer yet. It can take a few seconds to appear.');
    await onChange(settled.at(-1)?.settlement);
  };
  const plain = () => pay.run('Sending a plain transfer', async () => {
    const { Address } = await import('@stellar/stellar-sdk');
    const { hash } = await call(USDC, 'transfer', [addr(wallet), new Address(address!).toScVal(), i128(units)]);
    setTrail((t) => [...t, { label: 'Sent to the W address', hash }]);
    await settle();
  });

  return (
    <>
      <h1>{usdc(owed)} USDC to repay</h1>
      <p>Due {due}. {borrowTx && <>The proof was checked and the loan paid out in <Tx hash={borrowTx} />.</>}</p>
      <label>Pay
        <span className="money big"><input type="number" min="0.01" step="0.0000001" value={amount} onChange={(e) => setAmount(e.target.value)} /><i>USDC</i></span>
      </label>
      {short_ && <p className="problem">This wallet holds {usdc(balance!)} USDC.</p>}
      <p className="actions"><Button onClick={repay} busy={pay.busy} disabled={short_ || units <= 0n}>Repay with passkey</Button></p>
      <Waiting on={pay.busy} />
      <Problem text={pay.error} />

      <div className="waddr">
        <div className="qr" dangerouslySetInnerHTML={{ __html: qr ?? '' }} role="img" aria-label="QR code of the repayment address" />
        <div>
          <h2>Or pay this loan’s own address</h2>
          <p>It belongs to loan {loan.id.toString()} only. Send USDC to it from any Stellar wallet that supports W addresses, with no memo.</p>
          <code>{address ?? 'Reading from the contract…'}</code>
          <p className="actions small">
            {address && <Copy text={address} />}
            <button type="button" className="copy" disabled={!address || short_ || !!pay.busy || units <= 0n} onClick={plain}>Send from my wallet</button>
            <button type="button" className="copy" disabled={!!watch.busy} onClick={() => watch.run('Checking', settle)}>{watch.busy ?? 'Check for transfers'}</button>
          </p>
          {note && <p className="hint">{note}</p>}
          <Problem text={watch.error} />
        </div>
      </div>
      {trail.length > 0 && <ul className="trail">{trail.map((t) => <li key={t.hash}>{t.label} <Tx hash={t.hash}>{short(t.hash, 6)}</Tx></li>)}</ul>}
    </>
  );
}
