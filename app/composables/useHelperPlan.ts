import { createHelperPlan } from '~/utils/helper-plan-state';

/** The helper plan of one event: loads on open, reloads after actions and when the page becomes visible again. */
export function useHelperPlan(eventId: string) {
  const state = createHelperPlan(useHelperApi(), eventId, {
    listen: (onVisible) => {
      if (typeof document === 'undefined') {
        return () => {};
      }
      const handler = () => {
        if (document.visibilityState === 'visible') {
          onVisible();
        }
      };
      document.addEventListener('visibilitychange', handler);
      return () => document.removeEventListener('visibilitychange', handler);
    },
  });
  if (getCurrentScope()) {
    onScopeDispose(state.dispose);
  }
  void state.reload();
  return state;
}
