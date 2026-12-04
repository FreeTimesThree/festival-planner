/** The part of `HTMLDialogElement` the helper uses; happy-dom and old browsers may lack `showModal`/`close`. */
export interface DialogLike {
  open: boolean
  showModal?: () => void
  close?: () => void
  setAttribute?: (name: string, value: string) => void
  removeAttribute?: (name: string) => void
}

/** Opens the dialog as a modal (non-modal `open` attribute as the fallback); does nothing when it is open already. */
export function openDialog(dialog: DialogLike | null | undefined): void {
  if (!dialog || dialog.open) {
    return;
  }
  if (typeof dialog.showModal === 'function') {
    dialog.showModal();
  }
  else {
    dialog.setAttribute?.('open', '');
  }
}

/** Closes the dialog; does nothing when it is closed already. */
export function closeDialog(dialog: DialogLike | null | undefined): void {
  if (!dialog || !dialog.open) {
    return;
  }
  if (typeof dialog.close === 'function') {
    dialog.close();
  }
  else {
    dialog.removeAttribute?.('open');
  }
}

/** A click on the `<dialog>` element itself (not on its content) hit the backdrop. */
export function isBackdropClick(event: { target: unknown, currentTarget: unknown }): boolean {
  return event.target === event.currentTarget;
}
