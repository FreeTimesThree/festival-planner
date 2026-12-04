/** The one-time name offer to an owner: only without a name, as owner of an event, and not offered before. */
export function shouldOfferName(input: { name: string | null, isOwner: boolean, alreadyOffered: boolean }): boolean {
  return !input.name && input.isOwner && !input.alreadyOffered;
}

const offerKey = (personId: string) => `name-offered:${personId}`;

/** Whether the offer was shown to this person in this browser; false when the storage is not available. */
export function wasNameOffered(personId: string): boolean {
  try {
    return localStorage.getItem(offerKey(personId)) === '1';
  }
  catch {
    return false;
  }
}

/** Remembers the offer; silent when the storage is not available. */
export function markNameOffered(personId: string): void {
  try {
    localStorage.setItem(offerKey(personId), '1');
  }
  catch {
    // The page works without storage; the offer may then show again.
  }
}
