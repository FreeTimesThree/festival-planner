import type { InvitationDeps } from '#modules/events';

export const TEST_BASE_URL = 'https://app.example.test';

/** Deps of the events services that queue invitations: the database plus base URL and clock from the composition root. */
export function eventDeps(db: InvitationDeps['db'], overrides: Partial<Omit<InvitationDeps, 'db'>> = {}): InvitationDeps {
  return { db, baseUrl: TEST_BASE_URL, clock: () => new Date(), ...overrides };
}
