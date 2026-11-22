import { browserLoginDeps, createLoginFlow } from '~/utils/login-flow'

/** The login page's state; after a successful sign-in it reloads the session and goes to the manager area. */
export function useLoginFlow() {
  const { refresh } = useSession()
  return createLoginFlow(browserLoginDeps(useAuthApi(), async () => {
    await refresh()
    await navigateTo('/manager')
  }))
}
