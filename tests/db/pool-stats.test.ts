import { describe, expect, it, vi } from 'vitest';
import { createPoolStats } from '../../server/database/pool-stats';

function setup(max = 10) {
  const pool = { totalCount: 0, idleCount: 0, waitingCount: 0 };
  const log = { warn: vi.fn(), info: vi.fn() };
  return { pool, log, stats: createPoolStats({ pool, max, log }) };
}

describe('createPoolStats', () => {
  it('keeps the maxima across samples and reports one fixed line, then resets', () => {
    const { pool, log, stats } = setup();
    Object.assign(pool, { totalCount: 5, idleCount: 4, waitingCount: 0 });
    stats.sample();
    Object.assign(pool, { totalCount: 9, idleCount: 2, waitingCount: 0 });
    stats.sample();
    Object.assign(pool, { totalCount: 6, idleCount: 5, waitingCount: 0 });
    stats.sample();
    stats.report();
    expect(log.info).toHaveBeenCalledTimes(1);
    expect(log.info).toHaveBeenCalledWith('database pool last hour: in_use_max=7 waiting_max=0 total_max=9 max=10');
    expect(log.warn).not.toHaveBeenCalled();
    stats.report();
    expect(log.info).toHaveBeenCalledTimes(1);
  });

  it('logs nothing for an hour without use', () => {
    const { pool, log, stats } = setup();
    Object.assign(pool, { totalCount: 3, idleCount: 3 });
    for (let i = 0; i < 3600; i++) {
      stats.sample();
    }
    stats.report();
    expect(log.info).not.toHaveBeenCalled();
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('warns when requests waited', () => {
    const { pool, log, stats } = setup();
    Object.assign(pool, { totalCount: 4, idleCount: 1, waitingCount: 2 });
    stats.sample();
    stats.report();
    expect(log.warn).toHaveBeenCalledWith('database pool last hour: in_use_max=3 waiting_max=2 total_max=4 max=10');
    expect(log.info).not.toHaveBeenCalled();
  });

  it('warns when in use reached the maximum', () => {
    const { pool, log, stats } = setup(4);
    Object.assign(pool, { totalCount: 4, idleCount: 0, waitingCount: 0 });
    stats.sample();
    stats.report();
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.info).not.toHaveBeenCalled();
  });

  it('the line contains only fixed text and numbers', () => {
    const { pool, log, stats } = setup();
    Object.assign(pool, { totalCount: 2, idleCount: 1 });
    stats.sample();
    stats.report();
    expect(log.info.mock.calls[0]![0]).toMatch(/^database pool last hour: in_use_max=\d+ waiting_max=\d+ total_max=\d+ max=\d+$/);
  });
});
