/**
 * The event the manager area currently shows: its id comes from the route (`/manager/events/[eventId]/...`),
 * its name from `GET /api/manager/events/:eventId`. Both are null outside an event.
 */
export function useOpenEvent() {
  const route = useRoute()
  const eventApi = useEventApi()

  const eventId = computed(() => {
    const id = route.params.eventId
    return typeof id === 'string' && id !== '' ? id : null
  })

  const { data: event } = useAsyncData(
    'open-event',
    async () => {
      if (!eventId.value) {
        return null
      }
      try {
        return await eventApi.get(eventId.value)
      }
      catch {
        return null // the page itself reports a missing or forbidden event
      }
    },
    { watch: [eventId] },
  )

  const eventName = computed(() => (eventId.value ? event.value?.name ?? null : null))

  return { eventId, eventName }
}
