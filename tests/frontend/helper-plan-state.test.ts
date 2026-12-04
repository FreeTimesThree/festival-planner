import { describe, expect, it, vi } from 'vitest';
import type { HelperCountsDto, HelperPlanDto } from '~/composables/api-types';
import { createHelperPlan, type HelperPlanApi } from '~/utils/helper-plan-state';

const planWith = (count: number): HelperPlanDto => ({
  event: {} as HelperPlanDto['event'],
  stations: [],
  shifts: [
    { id: 's1', stationId: 'st', startsAt: 'a', endsAt: 'b', capacity: 3, count, phase: 'event' },
    { id: 's2', stationId: 'st', startsAt: 'a', endsAt: 'b', capacity: 3, count: 0, phase: 'event' },
  ],
  mine: [],
  mates: [],
});
const counts = (c1: number, c2: number): HelperCountsDto => ({
  counts: [{ shiftId: 's1', capacity: 3, count: c1 }, { shiftId: 's2', capacity: 3, count: c2 }],
});

const failing = (code: string, body: object = { code }) => async (): Promise<never> => {
  throw Object.assign(new Error(code), { code, body });
};

function setup(over: Partial<HelperPlanApi> = {}) {
  const base = {
    plan: vi.fn(async () => planWith(0)),
    signUp: vi.fn(async () => counts(1, 0)),
    signOut: vi.fn(async () => counts(0, 0)),
    move: vi.fn(async () => counts(0, 1)),
  };
  const api = { ...base, ...over } as typeof base;
  let visible: (() => void) | null = null;
  const remove = vi.fn(() => {
    visible = null;
  });
  const state = createHelperPlan(api, 'e1', { listen: (fn) => {
    visible = fn;
    return remove;
  } });
  return { api, state, remove, fireVisible: () => visible?.() };
}

describe('helper plan state', () => {
  it('applies the counts at once, then reloads', async () => {
    let release: (p: HelperPlanDto) => void = () => {};
    const { api, state } = setup();
    await state.reload();
    api.plan.mockImplementationOnce(() => new Promise(res => (release = res)));
    const done = state.signUp('s1');
    await vi.waitFor(() => expect(api.plan).toHaveBeenCalledTimes(2));
    expect(state.plan.value?.shifts[0]!.count).toBe(1);
    release(planWith(1));
    expect(await done).toBe(true);
    expect(state.error.value).toBeNull();
    expect(api.signUp).toHaveBeenCalledWith('e1', 's1');
  });

  it('applies the counts of a switch to both shifts', async () => {
    const { api, state } = setup();
    await state.reload();
    // The reload answers are held back, so only the applied counts are visible.
    api.plan.mockImplementationOnce(() => new Promise(() => {}));
    void state.move('s1', 's2');
    await vi.waitFor(() => expect(api.plan).toHaveBeenCalledTimes(2));
    expect(state.plan.value?.shifts.map(s => s.count)).toEqual([0, 1]);
  });

  it('keeps the plan on a failed action, exposes the code and the overlap conflict, and reloads', async () => {
    const conflict = { shiftId: 'x', stationId: 'st', stationName: 'Bar', startsAt: 'a', endsAt: 'b' };
    const { api, state } = setup({ signUp: failing('overlap', { code: 'overlap', conflict }) });
    await state.reload();
    const before = state.plan.value;
    expect(await state.signUp('s1')).toBe(false);
    expect(state.error.value).toEqual({ code: 'overlap', conflict });
    expect(state.plan.value?.shifts.map(s => s.count)).toEqual(before?.shifts.map(s => s.count));
    expect(api.plan).toHaveBeenCalledTimes(2);
  });

  it('exposes a plain error code without conflict', async () => {
    const { state } = setup({ signOut: failing('shift_full') });
    await state.signOut('s1');
    expect(state.error.value).toEqual({ code: 'shift_full' });
  });

  it('reloads when the page becomes visible and stops after dispose', async () => {
    const { api, state, remove, fireVisible } = setup();
    fireVisible();
    await vi.waitFor(() => expect(api.plan).toHaveBeenCalledTimes(1));
    state.dispose();
    expect(remove).toHaveBeenCalledTimes(1);
    fireVisible();
    expect(api.plan).toHaveBeenCalledTimes(1);
  });

  it('runs one reload at a time and one follow-up for requests during it', async () => {
    const { api, state } = setup();
    const releases: Array<() => void> = [];
    api.plan.mockImplementation(() => new Promise(res => releases.push(() => res(planWith(0)))));
    const a = state.reload();
    const b = state.reload();
    const c = state.reload();
    expect(api.plan).toHaveBeenCalledTimes(1);
    releases[0]!();
    await vi.waitFor(() => expect(api.plan).toHaveBeenCalledTimes(2));
    releases[1]!();
    await Promise.all([a, b, c]);
    expect(api.plan).toHaveBeenCalledTimes(2);
    expect(state.loading.value).toBe(false);
  });

  it('leaves no timer running', async () => {
    vi.useFakeTimers();
    try {
      const { state } = setup();
      await state.signUp('s1');
      expect(vi.getTimerCount()).toBe(0);
    }
    finally {
      vi.useRealTimers();
    }
  });
});
