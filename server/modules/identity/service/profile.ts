import type { Locale } from '#shared/domain/locale';
import { parseOrThrow } from '#shared/errors';
import { localeSchema, personNameSchema } from '#shared/schemas';
import { PersonNotFoundError } from '../entities/errors';
import { findPersonById, platformAdminExists, updatePerson, type PersonRow } from '../outbound';
import type { IdentityDeps } from './deps';

export interface Profile { id: string, email: string, name: string | null, locale: Locale | null, isPlatformAdmin: boolean }

type ProfileDeps = Pick<IdentityDeps, 'db'>;

async function toProfile(deps: ProfileDeps, row: PersonRow): Promise<Profile> {
  return { ...row, isPlatformAdmin: await platformAdminExists(deps.db, row.email) };
}

export async function getProfile(deps: ProfileDeps, personId: string): Promise<Profile> {
  const row = await findPersonById(deps.db, personId);
  if (!row) {
    throw new PersonNotFoundError();
  }
  return toProfile(deps, row);
}

export async function setName(deps: ProfileDeps, input: { personId: string, name: string }): Promise<Profile> {
  const name = parseOrThrow(personNameSchema, input.name);
  const row = await updatePerson(deps.db, input.personId, { name });
  if (!row) {
    throw new PersonNotFoundError();
  }
  return toProfile(deps, row);
}

export async function setLocale(deps: ProfileDeps, input: { personId: string, locale: string }): Promise<Profile> {
  const locale = parseOrThrow(localeSchema, input.locale);
  const row = await updatePerson(deps.db, input.personId, { locale });
  if (!row) {
    throw new PersonNotFoundError();
  }
  return toProfile(deps, row);
}
