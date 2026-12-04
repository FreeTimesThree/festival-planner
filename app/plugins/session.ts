/** Loads the signed-in person once per page load (server render first), so header and middleware know the state. */
export default defineNuxtPlugin(async () => {
  const { person, refresh } = useSession();
  if (!person.value) {
    await refresh();
  }
});
