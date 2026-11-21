import { randomUUID } from 'node:crypto'
import type { Router } from 'h3'
import { createEvent, createMember, createPerson } from './factories'
import type { createHttpHarness } from './http'
import type { createTestDb } from './db'
import slotsGet from '../../server/api/manager/events/[eventId]/slots/index.get'
import slotsPost from '../../server/api/manager/events/[eventId]/slots/index.post'
import slotPatch from '../../server/api/manager/events/[eventId]/slots/[slotId]/index.patch'
import slotDelete from '../../server/api/manager/events/[eventId]/slots/[slotId]/index.delete'
import slotCopy from '../../server/api/manager/events/[eventId]/slots/[slotId]/copy.post'
import slotStationsGet from '../../server/api/manager/events/[eventId]/slots/[slotId]/stations/index.get'
import slotStationsPost from '../../server/api/manager/events/[eventId]/slots/[slotId]/stations/index.post'
import slotStationPut from '../../server/api/manager/events/[eventId]/slots/[slotId]/stations/[stationId]/index.put'
import slotStationDelete from '../../server/api/manager/events/[eventId]/slots/[slotId]/stations/[stationId]/index.delete'
import stationsGet from '../../server/api/manager/events/[eventId]/stations/index.get'
import stationsPost from '../../server/api/manager/events/[eventId]/stations/index.post'
import stationPatch from '../../server/api/manager/events/[eventId]/stations/[stationId]/index.patch'
import stationDelete from '../../server/api/manager/events/[eventId]/stations/[stationId]/index.delete'

type Db = ReturnType<typeof createTestDb>
type Harness = Awaited<ReturnType<typeof createHttpHarness>>

export const WRITE = { origin: 'http://localhost:3000' }
export const FOREIGN = { origin: 'https://evil.example' }

export function planningRoutes(router: Router) {
  const base = '/api/manager/events/:eventId'
  router.get(`${base}/slots`, slotsGet)
  router.post(`${base}/slots`, slotsPost)
  router.patch(`${base}/slots/:slotId`, slotPatch)
  router.delete(`${base}/slots/:slotId`, slotDelete)
  router.post(`${base}/slots/:slotId/copy`, slotCopy)
  router.get(`${base}/slots/:slotId/stations`, slotStationsGet)
  router.post(`${base}/slots/:slotId/stations`, slotStationsPost)
  router.put(`${base}/slots/:slotId/stations/:stationId`, slotStationPut)
  router.delete(`${base}/slots/:slotId/stations/:stationId`, slotStationDelete)
  router.get(`${base}/stations`, stationsGet)
  router.post(`${base}/stations`, stationsPost)
  router.patch(`${base}/stations/:stationId`, stationPatch)
  router.delete(`${base}/stations/:stationId`, stationDelete)
}

/** An event with an owner, a manager and a helper, a second event with its own manager, and a stranger. */
export async function planningWorld(db: Db, h: Harness) {
  const ev = await createEvent(db)
  const manager = await createMember(db, ev, { isManager: true })
  const owner = await createMember(db, ev, { isManager: true, isOwner: true })
  const helper = await createMember(db, ev)
  const otherEvent = await createEvent(db)
  const otherManager = await createMember(db, otherEvent, { isManager: true })
  const outsider = await createPerson(db)
  return {
    ev, otherEvent, helper,
    managerToken: await h.createSessionFor(manager.id),
    ownerToken: await h.createSessionFor(owner.id),
    helperToken: await h.createSessionFor(helper.id),
    otherManagerToken: await h.createSessionFor(otherManager.id),
    outsiderToken: await h.createSessionFor(outsider.id),
  }
}

export const unknownId = () => randomUUID()
