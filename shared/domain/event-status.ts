import type { ObjectValues } from '#shared/types';

export const EVENT_STATUS = { CONCEPT: 'concept', ONGOING: 'ongoing', ARCHIVED: 'archived' } as const;
export type EventStatus = ObjectValues<typeof EVENT_STATUS>;
