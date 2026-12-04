import { guardRoute, MANAGER_HOME } from '~/utils/auth-guard';
import { resolveLanding } from '~/utils/landing';

/** Default-deny: every page needs a session unless its page meta says `public: true`. The session comes from the session plugin (also during server rendering). */
export default defineNuxtRouteMiddleware(async (to) => {
  const { person } = useSession();
  let target = guardRoute({ path: to.path, isPublic: to.meta.public === true }, person.value !== null);
  if (target === MANAGER_HOME) {
    // Only `/` and `/login` get here for a signed-in person; the events are loaded just for this decision.
    target = await resolveLanding(() => useEventApi().listOwn());
  }
  if (target && target !== to.path) {
    return navigateTo(target);
  }
});
