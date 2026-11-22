import type { z } from 'zod'
import type { EventStatus, Locale, StationKind } from '#shared/domain'
import type { EventInput, RequiredInput, SlotInput, StationInput, eventStatusInputSchema } from '#shared/schemas'
import type { Phase } from '#shared/time'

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

export interface SlotDto {
  id: string
  name: string
  startsAt: string
  endsAt: string
  /** Set by the listing only. */
  phase?: Phase
}

export interface StationDto {
  id: string
  name: string
  kind: StationKind
  location: string | null
  description: string | null
}

/** A station inside a shift; `required` is null for the floater. */
export interface SlotStationDto extends StationDto {
  required: number | null
  assignmentCount: number
}

export interface SlotStationsDto {
  stations: SlotStationDto[]
  floater: SlotStationDto | null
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

export type EventCreateInput = EventInput
export type EventUpdateInput = Partial<EventInput>
export type EventStatusInput = z.input<typeof eventStatusInputSchema>

export type SlotCreateInput = SlotInput
export type SlotUpdateInput = Partial<SlotInput>
export interface SlotCopyInput {
  targetStartsAt: SlotInput['startsAt']
  name?: SlotInput['name']
  copyStations?: boolean
}

export type StationCreateInput = StationInput
export type StationUpdateInput = Partial<StationInput>

/** Adds a station to a shift: an existing one by id, or a new one created in the same call. */
export type SlotStationAddInput
  = | { stationId: string, required: RequiredInput }
    | { newStation: StationInput, required: RequiredInput }
