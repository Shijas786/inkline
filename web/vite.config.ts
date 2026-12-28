import react from '@vitejs/plugin-react';
import { existsSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

/** Serves the Vercel functions in ./api during `npm run dev`. */
function functions(): Plugin {
  return {
    name: 'functions',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const name = req.url?.match(/^\/api\/([a-z]+)$/)?.[1];
        if (!name || !existsSync(`api/${name}.ts`)) return next();
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk as Buffer);
        const module = await server.ssrLoadModule(`/api/${name}.ts`);
        const response: Response = await module.POST(
          new Request(`http://localhost${req.url}`, { method: 'POST', body: Buffer.concat(chunks) }),
        );
        res.statusCode = response.status;
        res.setHeader('content-type', 'application/json');
        res.end(await response.text());
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), functions()],
  define: { global: 'globalThis' },
  resolve: { dedupe: ['@stellar/stellar-sdk'] },
  optimizeDeps: { include: ['buffer', '@stellar/stellar-sdk', '@stellar/stellar-sdk/rpc', 'snarkjs', 'circomlibjs'] },
  build: { target: 'es2022', chunkSizeWarningLimit: 2500 },
});
