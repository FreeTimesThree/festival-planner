import type { DbOrTx } from '../../../database';
import { MemberNotFoundError } from '../entities/members';
import type { MemberFlags } from '../entities/members';
import { selectMember } from '../outbound/members';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Unknown, malformed or foreign person id: the same `MemberNotFoundError`. */
export async function requireMember(tx: DbOrTx, eventId: string, personId: string): Promise<MemberFlags> {
  if (!UUID.test(personId)) {
    throw new MemberNotFoundError();
  }
  const current = await selectMember(tx, eventId, personId);
  if (!current) {
    throw new MemberNotFoundError();
  }
  return current;
}
