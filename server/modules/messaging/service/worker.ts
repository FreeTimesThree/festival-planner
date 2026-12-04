import type { Database } from '../../../database';
import { purgeOutbox, runQueueOnce, type OutboxResultHook } from './outbox';
import { purgeMailSend } from './router';
import type { MailRouter } from './router';

export const DEFAULT_WORKER_POLL_MS = 5_000;
export const DEFAULT_WORKER_BATCH_SIZE = 20;
export const RETENTION_INTERVAL_MS = 3_600_000;

export type MailWorkerDeps = {
  db: Database
  router: MailRouter
  clock?: () => Date
  onResult?: OutboxResultHook
  pollMs?: number
  batchSize?: number
  /** At most one retention run per this interval; the first run happens at start. */
  retentionIntervalMs?: number
  /** Rows per delete statement in the retention. */
  purgeChunkSize?: number
  /** Fixed texts and counts only, never addresses. */
  log?: (line: string) => void
};

export type MailWorker = { stop: () => Promise<void> };

function errorClass(e: unknown): string {
  return e instanceof Error ? e.constructor.name : typeof e;
}

/**
 * Starts the queue loop: `runQueueOnce` every `pollMs` (immediately again while rows were found) plus the retention
 * at most once per `retentionIntervalMs`. `stop()` stops claiming, waits for the running pass and resolves.
 * The caller owns the pool and closes it after `stop()`.
 */
export function startMailWorker(deps: MailWorkerDeps): MailWorker {
  const clock = deps.clock ?? (() => new Date());
  const pollMs = deps.pollMs ?? DEFAULT_WORKER_POLL_MS;
  const retentionMs = deps.retentionIntervalMs ?? RETENTION_INTERVAL_MS;
  const log = deps.log ?? (() => {});
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let wake: (() => void) | undefined;
  let lastRetention: number | undefined;

  function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      wake = resolve;
      timer = setTimeout(resolve, ms);
    });
  }

  async function retention(): Promise<void> {
    const now = clock();
    if (lastRetention !== undefined && now.getTime() - lastRetention < retentionMs) {
      return;
    }
    lastRetention = now.getTime();
    try {
      const outbox = await purgeOutbox(deps.db, now, deps.purgeChunkSize);
      const send = await purgeMailSend(deps.db, now, deps.purgeChunkSize);
      log(`mail worker retention: outbox_deleted=${outbox} send_log_deleted=${send}`);
    }
    catch (e) {
      log(`mail worker retention failed: ${errorClass(e)}`);
    }
  }

  async function loop(): Promise<void> {
    while (!stopped) {
      let processed = 0;
      try {
        await retention();
        if (!stopped) {
          processed = await runQueueOnce({
            db: deps.db, router: deps.router, clock, onResult: deps.onResult, batchSize: deps.batchSize ?? DEFAULT_WORKER_BATCH_SIZE,
          });
          if (processed > 0) {
            log(`mail worker processed ${processed} mails`);
          }
        }
      }
      catch (e) {
        log(`mail worker pass failed: ${errorClass(e)}`);
      }
      if (!stopped && processed === 0) {
        await sleep(pollMs);
      }
    }
  }

  const running = loop();
  return {
    async stop() {
      stopped = true;
      clearTimeout(timer);
      wake?.();
      await running;
    },
  };
}
