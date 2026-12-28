import { useCallback, useEffect, useState } from 'react';
import { CREDIT, contractUrl, getBalance, getStats, short, usdc, type Stats } from './chain';
import { Home } from './pages/Home';
import { Borrow } from './pages/Borrow';
import { Lend } from './pages/Lend';
import { Verify } from './pages/Verify';
import { Loans } from './pages/Loans';
import { Logo } from './ui';
import { restoreWallet } from './wallet';

export interface Shared {
  wallet: string | null;
  setWallet: (w: string | null) => void;
  balance: bigint | null;
  stats: Stats | null;
  refresh: () => Promise<void>;
}

const PAGES = { borrow: Borrow, lend: Lend, verify: Verify, loans: Loans } as const;
const route = () => location.hash.replace(/^#\//, '').split('?')[0];

export function App() {
  const [page, setPage] = useState(route);
  const [wallet, setWallet] = useState<string | null>(null);
  const [balance, setBalance] = useState<bigint | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);

  useEffect(() => {
    const go = () => { setPage(route()); scrollTo(0, 0); };
    addEventListener('hashchange', go);
    restoreWallet(false).then(setWallet, () => {});
    return () => removeEventListener('hashchange', go);
  }, []);

  const refresh = useCallback(async () => {
    const [s, b] = await Promise.all([getStats(), wallet ? getBalance(wallet) : null]);
    setStats(s);
    setBalance(b);
  }, [wallet]);
  useEffect(() => {
    refresh().catch(console.error);
    const timer = setInterval(() => refresh().catch(() => {}), 20_000);
    return () => clearInterval(timer);
  }, [refresh]);

  const Page = PAGES[page as keyof typeof PAGES];
  const shared: Shared = { wallet, setWallet, balance, stats, refresh };
  return (
    <>
      <header className="top">
        <Logo />
        <nav aria-label="Main">
          {([['borrow', 'Borrow'], ['lend', 'Lend'], ['verify', 'Verify'], ['loans', 'Loans']] as const).map(([id, label]) => (
            <a key={id} href={`#/${id}`} aria-current={page === id ? 'page' : undefined}>{label}</a>
          ))}
        </nav>
        {wallet ? (
          <a className="chip" href={contractUrl(wallet)} target="_blank" rel="noreferrer" title={wallet}>
            <b>{balance === null ? '…' : usdc(balance)} USDC</b><span>{short(wallet, 4)}</span>
          </a>
        ) : (
          <a className="chip" href="#/borrow"><b>Get started</b></a>
        )}
      </header>
      <main>{Page ? <Page {...shared} /> : <Home {...shared} />}</main>
      <footer className="end">
        <span>Stellar testnet. Test USDC has no value.</span>
        <a href={contractUrl(CREDIT)} target="_blank" rel="noreferrer">Contract {short(CREDIT)} ↗</a>
        <a href="https://github.com/Shijas786/inkline" target="_blank" rel="noreferrer">Source ↗</a>
      </footer>
    </>
  );
}
