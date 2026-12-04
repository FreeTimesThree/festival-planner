/**
 * The event the manager or helper area currently shows: its id comes from the route (`/manager/events/[eventId]/...`
 * or `/helper/events/[eventId]/...`), its name from `GET /api/manager/events/:eventId` (manager area) or from
 * `GET /api/me/events` (helper area, works for every member). Both are null outside an event.
 */
export function useOpenEvent() {
  const route = useRoute();
  const eventApi = useEventApi();

  const eventId = computed(() => {
    const id = route.params.eventId;
    return typeof id === 'string' && id !== '' ? id : null;
  });

  const isHelper = computed(() => isHelperPath(route.path));

  const { data: event } = useAsyncData(
    'open-event',
    async () => {
      if (!eventId.value) {
        return null;
      }
      try {
        if (isHelper.value) {
          return (await eventApi.listOwn()).find(e => e.id === eventId.value) ?? null;
        }
        return await eventApi.get(eventId.value);
      }
      catch {
        return null; // the page itself reports a missing or forbidden event
      }
    },
    { watch: [eventId, isHelper] },
  );

  const eventName = computed(() => (eventId.value ? event.value?.name ?? null : null));

  return { eventId, eventName };
}
