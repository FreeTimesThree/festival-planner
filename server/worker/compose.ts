import { recordInvitationResult } from '#modules/events';
import { MAIL_OUTBOX_KIND } from '#modules/messaging';
import type { OutboxResultHook } from '#modules/messaging';

/**
 * Wires the outbox result hook of the worker: the final result of an invitation mail sets the state of its
 * invitation. Other kinds are ignored. Used by the worker process and by tests.
 */
export function createResultHook(): OutboxResultHook {
  return async (tx, row, outcome) => {
    if (row.kind === MAIL_OUTBOX_KIND.INVITATION) {
      await recordInvitationResult(tx, row.id, outcome);
    }
  };
}
