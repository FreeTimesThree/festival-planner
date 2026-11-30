import { guardRoute } from '~/utils/auth-guard'

/** Default-deny: every page needs a session unless its page meta says `public: true`. The session comes from the session plugin (also during server rendering). */
export default defineNuxtRouteMiddleware((to) => {
  const { person } = useSession()
  const target = guardRoute({ path: to.path, isPublic: to.meta.public === true }, person.value !== null)
  if (target && target !== to.path) {
    return navigateTo(target)
  }
})
