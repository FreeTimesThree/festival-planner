import type { ObjectValues } from '#shared/types'

export const STATION_KIND = { NORMAL: 'normal', FLOATER: 'floater' } as const
export type StationKind = ObjectValues<typeof STATION_KIND>
