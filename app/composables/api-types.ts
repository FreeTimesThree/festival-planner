import type { z } from 'zod';
import type { AddMemberResult, EventStatus, Locale } from '#shared/domain';
import type { EventInput, ShiftInput as ShiftBody, ShiftUpdateInput as ShiftUpdateBody, StationInput, eventStatusInputSchema } from '#shared/schemas';
import type { Phase } from '#shared/time';

// Response shapes of the me, manager and owner routes (mirrors server/utils/event-response.ts and planning-response.ts).
// Written by hand: the server utils cannot be imported from the app, so a change there must be mirrored here.

export interface EventDto {
  id: string
  name: string
  startsAt: string
  endsAt: string
  timezone: string
  status: EventStatus
  locales: Locale[]
  defaultLocale: Locale
  isManager: boolean
  isOwner: boolean
}

export interface ShiftDto {
  id: string
  stationId: string
  startsAt: string
  endsAt: string
  capacity: number
  /** Number of sign-ups. */
  count: number
  phase: Phase
}

export interface StationDto {
  id: string
  name: string
  location: string | null
  description: string | null
}

/** Login status of a member as the manager sees it (mirrors `LOGIN_STATUS` of the identity module). */
export type MemberLoginStatus = 'ok' | 'code_locked' | 'rate_limited' | 'mail_capped';

/** `none`: no invitation (concept event, owner, or added before invitations existed). */
export type MemberInvitationStatus = 'none' | 'queued' | 'sent' | 'failed';

/** One row of `GET /api/manager/events/:eventId/members`. */
export interface MemberDto {
  personId: string
  name: string | null
  address: string
  isManager: boolean
  isOwner: boolean
  assignmentCount: number
  loginStatus: MemberLoginStatus
  invitationStatus: MemberInvitationStatus
}

/** Response of `POST .../members/:personId/invitation`. */
export interface MemberInvitationDto {
  invitationStatus: MemberInvitationStatus
}

/** Response of `POST .../members`. */
export interface MemberAddResultDto {
  added: number
  promoted: number
  alreadyMember: number
  results: { address: string, personId: string, result: AddMemberResult }[]
}

/** Response of `PATCH .../members/:personId`. */
export interface MemberRoleChangeDto {
  isManager: boolean
  isOwner: boolean
}

/** `GET /api/me`. */
export interface ProfileDto {
  id: string
  email: string
  name: string | null
  locale: Locale | null
  isPlatformAdmin: boolean
}

// Request shapes are derived from the shared Zod input schemas, so forms and server validate the same rules.

export type EventCreateInput = EventInput;
export type EventUpdateInput = Partial<EventInput>;
export type EventStatusInput = z.input<typeof eventStatusInputSchema>;

export type ShiftInput = ShiftBody;
export type ShiftUpdateInput = ShiftUpdateBody;

export type StationCreateInput = StationInput;
export type StationUpdateInput = Partial<StationInput>;

/** Another helper on one of the caller's shifts: id and name only, never an email address. */
export interface HelperMateDto {
  shiftId: string
  personId: string
  name: string | null
}

/** Helper view of one event (mirrors `helperPlanResponse` in server/utils/helper-response.ts). Concept: `event` only. */
export interface HelperPlanDto {
  event: EventDto
  stations: StationDto[]
  shifts: ShiftDto[]
  /** Ids of the shifts the caller is signed up for. */
  mine: string[]
  /** Shift mates, only for shifts in `mine`, never the caller. */
  mates: HelperMateDto[]
}

/** Fill status of one shift after a helper change. */
export interface HelperCountDto {
  shiftId: string
  capacity: number
  count: number
}

/** Answer of helper sign-up, sign-out and switch (mirrors `helperCountsResponse` in server/utils/helper-assignment-response.ts). */
export interface HelperCountsDto {
  counts: HelperCountDto[]
}
