import { useEffect, useRef, useState, type ReactNode } from 'react';
import { explain, short, txUrl, usd } from './chain';

export function Logo() {
  return (
    <a className="logo" href="#/" aria-label="Inkline home">
      <svg viewBox="0 0 22 20" width="22" height="20" aria-hidden>
        <rect width="22" height="5" fill="currentColor" />
        <rect y="7.5" width="14" height="5" fill="var(--mark)" />
        <rect y="15" width="18" height="5" fill="currentColor" />
      </svg>
      Inkline
    </a>
  );
}

/** Runs one async action at a time and keeps its progress and error text. */
export function useAction() {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (label: string, work: () => Promise<void>) => {
    setBusy(label);
    setError(null);
    try {
      await work();
    } catch (e) {
      console.error(e);
      setError(explain(e));
    } finally {
      setBusy(null);
    }
  };
  return { busy, error, run };
}

export function Button(props: {
  children: ReactNode; onClick?: () => void; busy?: string | null; disabled?: boolean; kind?: 'ink' | 'line'; type?: 'submit' | 'button';
}) {
  return (
    <button
      type={props.type ?? 'button'}
      className={`btn ${props.kind ?? 'ink'}`}
      onClick={props.onClick}
      disabled={props.disabled || !!props.busy}
      aria-busy={!!props.busy}
    >
      {props.busy ? <><i className="nib" aria-hidden />{props.busy}…</> : props.children}
    </button>
  );
}

export const Problem = ({ text }: { text: string | null }) => (text ? <p className="problem" role="alert">{text}</p> : null);

export const Tx = ({ hash, children }: { hash: string; children?: ReactNode }) => (
  <a className="tx" href={txUrl(hash)} target="_blank" rel="noreferrer">{children ?? short(hash, 6)} ↗</a>
);

export function Copy({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="copy"
      onClick={() => navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1600); })}
    >
      {done ? 'Copied' : 'Copy'}
    </button>
  );
}

const MONTHS = (end: number) =>
  [2, 1, 0].map((back) => {
    const d = new Date(end * 1000);
    return new Date(d.getFullYear(), d.getMonth() - back, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  });

/** The payslip. `inked` covers everything the chain never sees. */
export function Payslip(props: { income: number[] | null; periodEnd?: number; inked: boolean; floor?: number; stamp?: ReactNode; foot?: ReactNode }) {
  const end = props.periodEnd ?? Math.floor(Date.now() / 1000);
  const months = MONTHS(end);
  return (
    <article className={`slip ${props.inked ? 'inked' : ''}`} aria-label={props.inked ? 'Payslip with the salaries hidden' : 'Payslip'}>
      <header>
        <strong>Payslip</strong>
        <span>Testnet Payroll Desk</span>
      </header>
      <dl>
        {months.map((m, i) => (
          <div key={m}>
            <dt>{m}</dt>
            <dd>
              {props.income ? (
                <span className="redact" style={{ '--i': i } as any} aria-hidden={props.inked}>{usd(props.income[i])}</span>
              ) : (
                <span className="blank" />
              )}
            </dd>
          </div>
        ))}
        <div>
          <dt>Employee</dt>
          <dd>{props.income ? <span className="redact" style={{ '--i': 3 } as any} aria-hidden={props.inked}>On file</span> : <span className="blank" />}</dd>
        </div>
      </dl>
      <div className={`floor ${props.floor ? 'on' : ''}`}>
        <span>Every month is at least</span>
        <b>{props.floor ? usd(props.floor) : '—'}</b>
      </div>
      {props.stamp}
      {props.foot && <footer>{props.foot}</footer>}
    </article>
  );
}

export function Stamp({ ok, children }: { ok: boolean; children: ReactNode }) {
  return <div key={String(ok)} className={`stamp ${ok ? 'ok' : 'no'}`}>{children}</div>;
}

export function Count({ value, digits = 2 }: { value: number; digits?: number }) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return setShown(value);
    const start = performance.now();
    const base = from.current;
    let frame = 0;
    const tick = (t: number) => {
      const k = Math.min(1, (t - start) / 700);
      setShown(base + (value - base) * (1 - (1 - k) ** 3));
      if (k < 1) frame = requestAnimationFrame(tick);
      else from.current = value;
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return <>{shown.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}</>;
}

export const Waiting = ({ on }: { on: string | null }) =>
  on ? <p className="hint" role="status">Approve the passkey prompt. Stellar then confirms in about ten seconds.</p> : null;
