import { randomUUID } from 'node:crypto';
import type { Router } from 'h3';
import { createEvent, createMember, createPerson } from './factories';
import type { createHttpHarness } from './http';
import type { createTestDb } from './db';
import helperPlanGet from '../../server/api/helper/events/[eventId]/plan.get';
import helperSignUp from '../../server/api/helper/events/[eventId]/assignments/index.post';
import helperWithdraw from '../../server/api/helper/events/[eventId]/assignments/[shiftId]/index.delete';
import helperMove from '../../server/api/helper/events/[eventId]/assignments/[shiftId]/move.post';
import shiftsGet from '../../server/api/manager/events/[eventId]/shifts/index.get';
import shiftsPost from '../../server/api/manager/events/[eventId]/shifts/index.post';
import shiftPatch from '../../server/api/manager/events/[eventId]/shifts/[shiftId]/index.patch';
import shiftDelete from '../../server/api/manager/events/[eventId]/shifts/[shiftId]/index.delete';
import stationsGet from '../../server/api/manager/events/[eventId]/stations/index.get';
import stationsPost from '../../server/api/manager/events/[eventId]/stations/index.post';
import stationPatch from '../../server/api/manager/events/[eventId]/stations/[stationId]/index.patch';
import stationDelete from '../../server/api/manager/events/[eventId]/stations/[stationId]/index.delete';

type Db = ReturnType<typeof createTestDb>;
type Harness = Awaited<ReturnType<typeof createHttpHarness>>;

export const WRITE = { origin: 'http://localhost:3000' };
export const FOREIGN = { origin: 'https://evil.example' };

export function planningRoutes(router: Router) {
  const base = '/api/manager/events/:eventId';
  router.get(`${base}/shifts`, shiftsGet);
  router.post(`${base}/shifts`, shiftsPost);
  router.patch(`${base}/shifts/:shiftId`, shiftPatch);
  router.delete(`${base}/shifts/:shiftId`, shiftDelete);
  router.get(`${base}/stations`, stationsGet);
  router.post(`${base}/stations`, stationsPost);
  router.patch(`${base}/stations/:stationId`, stationPatch);
  router.delete(`${base}/stations/:stationId`, stationDelete);
}

/** Routes of the helper view: plan, sign-up, sign-out and switch. */
export function helperRoutes(router: Router) {
  router.get('/api/helper/events/:eventId/plan', helperPlanGet);
  router.post('/api/helper/events/:eventId/assignments', helperSignUp);
  router.delete('/api/helper/events/:eventId/assignments/:shiftId', helperWithdraw);
  router.post('/api/helper/events/:eventId/assignments/:shiftId/move', helperMove);
}

/** An event with an owner, a manager and a helper, a second event with its own manager, and a stranger. */
export async function planningWorld(db: Db, h: Harness) {
  const ev = await createEvent(db);
  const manager = await createMember(db, ev, { isManager: true });
  const owner = await createMember(db, ev, { isManager: true, isOwner: true });
  const helper = await createMember(db, ev);
  const otherEvent = await createEvent(db);
  const otherManager = await createMember(db, otherEvent, { isManager: true });
  const outsider = await createPerson(db);
  return {
    ev, otherEvent, helper,
    managerToken: await h.createSessionFor(manager.id),
    ownerToken: await h.createSessionFor(owner.id),
    helperToken: await h.createSessionFor(helper.id),
    otherManagerToken: await h.createSessionFor(otherManager.id),
    outsiderToken: await h.createSessionFor(outsider.id),
  };
}

export const unknownId = () => randomUUID();
