/** A signed-in person leaves the start page for the manager area. */
export default defineNuxtRouteMiddleware((to) => {
  const { person } = useSession()
  if (to.path === '/' && person.value) return navigateTo('/manager')
})
