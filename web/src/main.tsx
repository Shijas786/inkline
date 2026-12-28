import { Buffer } from 'buffer';
import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/martian-mono';
import { createRoot } from 'react-dom/client';
import './styles.css';

(globalThis as any).Buffer = Buffer;
const { App } = await import('./App');
createRoot(document.getElementById('root')!).render(<App />);
