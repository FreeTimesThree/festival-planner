// Mail worker process: no HTTP, no Nitro. Runs the outbox queue and its retention (see docs/ARCHITECTURE.md).
// Dev: `pnpm mail:worker`; production: `.output/worker.mjs` (built by `pnpm build:worker`), started by supervisord.
import { createPool } from '../database/client';
import { createDb } from '../database';
import { DEFAULT_WORKER_POLL_MS, createMailRouterFromConfig, readMailConfig, startMailWorker } from '#modules/messaging';
import { createResultHook } from './compose';

try {
  process.loadEnvFile('.env');
}
catch {
  // no .env file, rely on the process environment
}

function readPollMs(env: Record<string, string | undefined>): number {
  const raw = env.MAIL_WORKER_POLL_MS?.trim();
  if (!raw) {
    return DEFAULT_WORKER_POLL_MS;
  }
  if (!/^\d+$/.test(raw) || Number(raw) < 100) {
    throw new Error(`MAIL_WORKER_POLL_MS must be an integer of at least 100, got "${raw}"`);
  }
  return Number(raw);
}

const log = (line: string): void => console.info(line);

const pollMs = readPollMs(process.env);
const config = readMailConfig(process.env);
const pool = createPool(process.env);
const db = createDb(pool);
const router = createMailRouterFromConfig(config, db);
const worker = startMailWorker({ db, router, pollMs, onResult: createResultHook(), log });
log(`mail worker started: providers=${config.providers.length} poll_ms=${pollMs}`);

let stopping = false;
async function shutdown(signal: string): Promise<void> {
  if (stopping) {
    return;
  }
  stopping = true;
  log(`mail worker stopping on ${signal}`);
  await worker.stop();
  await pool.end();
  log('mail worker stopped');
}

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    shutdown(signal).catch((e: unknown) => {
      console.error(`mail worker shutdown failed: ${e instanceof Error ? e.constructor.name : typeof e}`);
      process.exitCode = 1;
    });
  });
}
