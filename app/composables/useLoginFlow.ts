import { resolveLanding } from '~/utils/landing';
import { browserLoginDeps, createLoginFlow } from '~/utils/login-flow';

/** The login page's state; after a successful sign-in it reloads the session and goes to the landing page of the person's role. */
export function useLoginFlow() {
  const { refresh } = useSession();
  const events = useEventApi();
  return createLoginFlow(browserLoginDeps(useAuthApi(), async () => {
    await refresh();
    await navigateTo(await resolveLanding(() => events.listOwn()));
  }));
}
