import { ref } from 'vue';
import type { HelperCountsDto, HelperPlanDto } from '~/composables/api-types';

/** The API calls the state needs; `useHelperApi()` satisfies it. */
export interface HelperPlanApi {
  plan: (eventId: string) => Promise<HelperPlanDto>
  signUp: (eventId: string, shiftId: string) => Promise<HelperCountsDto>
  signOut: (eventId: string, shiftId: string) => Promise<HelperCountsDto>
  move: (eventId: string, fromShiftId: string, toShiftId: string) => Promise<HelperCountsDto>
}

/** Hooks for "the page became visible again"; `listen` returns the function that removes the listener. */
export interface HelperPlanEnv {
  listen: (onVisible: () => void) => () => void
}

/** The shift that blocked a sign-up (body of an `overlap` answer). */
export interface HelperOverlapConflict {
  shiftId: string
  stationId: string
  stationName: string
  startsAt: string
  endsAt: string
}

export interface HelperPlanError {
  /** API error code, for `errorMessageKey`. */
  code: string
  conflict?: HelperOverlapConflict
}

function toError(err: unknown): HelperPlanError {
  const { code, body } = (err ?? {}) as { code?: unknown, body?: { conflict?: HelperOverlapConflict } };
  const error: HelperPlanError = { code: typeof code === 'string' ? code : 'request_failed' };
  if (error.code === 'overlap' && body?.conflict) {
    error.conflict = body.conflict;
  }
  return error;
}

/**
 * State of the helper plan of one event. The plan is reloaded on `load()`, after every action (the returned counts
 * are applied first) and when the page becomes visible again; no polling. A failed action keeps the plan, sets
 * `error` and reloads (the fill status may be stale). Only one reload runs at a time: a request during a running
 * reload is remembered and runs once after it.
 */
export function createHelperPlan(api: HelperPlanApi, eventId: string, env: HelperPlanEnv) {
  const plan = ref<HelperPlanDto | null>(null);
  const loading = ref(false);
  const error = ref<HelperPlanError | null>(null);
  let reloading: Promise<void> | null = null;
  let again = false;
  let disposed = false;

  function applyCounts(result: HelperCountsDto): void {
    const current = plan.value;
    if (!current) {
      return;
    }
    const byShift = new Map(result.counts.map(c => [c.shiftId, c]));
    plan.value = {
      ...current,
      shifts: current.shifts.map((s) => {
        const c = byShift.get(s.id);
        return c ? { ...s, count: c.count } : s;
      }),
    };
  }

  async function runReload(): Promise<void> {
    do {
      again = false;
      loading.value = true;
      try {
        const next = await api.plan(eventId);
        if (!disposed) {
          plan.value = next;
        }
      }
      catch (err) {
        if (!disposed) {
          error.value = toError(err);
        }
      }
      finally {
        loading.value = false;
      }
    } while (again && !disposed);
  }

  /** Reloads the plan; concurrent calls share one run (plus one follow-up run when asked during it). */
  function reload(): Promise<void> {
    if (reloading) {
      again = true;
      return reloading;
    }
    reloading = runReload().finally(() => {
      reloading = null;
    });
    return reloading;
  }

  async function act(call: () => Promise<HelperCountsDto>): Promise<boolean> {
    error.value = null;
    let ok = false;
    try {
      applyCounts(await call());
      ok = true;
    }
    catch (err) {
      error.value = toError(err);
    }
    // A failed reload must not hide the action error, so reload keeps its own error only when none is set.
    const kept = error.value;
    await reload();
    if (kept) {
      error.value = kept;
    }
    return ok;
  }

  const stopListening = env.listen(() => {
    void reload();
  });

  return {
    plan,
    loading,
    error,
    reload,
    signUp: (shiftId: string) => act(() => api.signUp(eventId, shiftId)),
    signOut: (shiftId: string) => act(() => api.signOut(eventId, shiftId)),
    move: (fromShiftId: string, toShiftId: string) => act(() => api.move(eventId, fromShiftId, toShiftId)),
    /** Removes the visibility listener. */
    dispose: () => {
      disposed = true;
      stopListening();
    },
  };
}
