import type { ObjectValues } from '../types'

export const ZONES = { BERLIN: 'Europe/Berlin' } as const
export type SupportedZone = ObjectValues<typeof ZONES>
export const DEFAULT_ZONE: SupportedZone = ZONES.BERLIN
