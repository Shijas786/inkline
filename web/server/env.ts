import deployment from '../src/deployment.json' with { type: 'json' };

export const RPC_URL = 'https://soroban-testnet.stellar.org';
export const PASSPHRASE = 'Test SDF Network ; September 2015';
export const CREDIT = deployment.credit;
export const USDC = deployment.usdc;
/** The smart-account build this app deploys for new passkeys. */
export const ACCOUNT_WASM = 'c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1';

export function secret(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

/** Contract error codes the functions act on. */
export const failedWith = (error: unknown, ...codes: number[]) =>
  codes.some((code) => String(error).includes(`Error(Contract, #${code})`));

export class BadRequest extends Error {}

export function handler(run: (body: any, request: Request) => Promise<unknown>) {
  return async (request: Request): Promise<Response> => {
    try {
      const text = await request.text();
      if (text.length > 60_000) throw new BadRequest('Request is too large');
      let body: unknown;
      try {
        body = JSON.parse(text || '{}');
      } catch {
        throw new BadRequest('Body must be JSON');
      }
      return Response.json(await run(body, request));
    } catch (error) {
      const known = error instanceof BadRequest;
      if (!known) console.error(error);
      const message = error instanceof Error ? error.message : String(error);
      return Response.json(
        { success: false, error: known ? message : `Request failed: ${message.slice(0, 300)}` },
        { status: known ? 400 : 502 },
      );
    }
  };
}
