/** The counters of a connection pool; a real `pg.Pool` satisfies this. */
export interface PoolCounters {
  totalCount: number
  idleCount: number
  waitingCount: number
}

export interface PoolStats {
  sample(): void
  report(): void
}

/**
 * Keeps the peaks of the pool since the last report. `sample()` is called often (every second),
 * `report()` logs one fixed line with numbers only and starts over; nothing is logged for an hour without use.
 */
export function createPoolStats(options: {
  pool: PoolCounters
  max: number
  log: { warn: (line: string) => void, info: (line: string) => void }
}): PoolStats {
  const { pool, max, log } = options;
  let inUseMax = 0;
  let waitingMax = 0;
  let totalMax = 0;

  return {
    sample() {
      inUseMax = Math.max(inUseMax, pool.totalCount - pool.idleCount);
      waitingMax = Math.max(waitingMax, pool.waitingCount);
      totalMax = Math.max(totalMax, pool.totalCount);
    },
    report() {
      const line = `database pool last hour: in_use_max=${inUseMax} waiting_max=${waitingMax} total_max=${totalMax} max=${max}`;
      const queued = waitingMax > 0 || inUseMax >= max;
      const used = inUseMax > 0;
      inUseMax = 0;
      waitingMax = 0;
      totalMax = 0;
      if (!used) {
        return;
      }
      if (queued) {
        log.warn(line);
      }
      else {
        log.info(line);
      }
    },
  };
}
