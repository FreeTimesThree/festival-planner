import type { OutboxResultHook } from '#modules/messaging'

/** Wires the outbox result hook of the worker; filled by the invitation task, a no-op until then. */
export function createResultHook(): OutboxResultHook | undefined {
  return undefined
}
