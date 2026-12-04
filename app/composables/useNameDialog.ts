/** Runs after the name was saved; one dialog exists at a time, and it only matters in the browser. */
let afterSave: (() => void) | null = null;

/** Whether the name dialog is open; shared so the header, the team page and the event list can open the same one. */
export function useNameDialog() {
  const open = useState<boolean>('name-dialog-open', () => false);
  return {
    open,
    /** Opens the dialog; `onSaved` runs once after the name was saved (not on cancel). */
    show: (onSaved?: () => void) => {
      afterSave = onSaved ?? null;
      open.value = true;
    },
    hide: () => {
      afterSave = null;
      open.value = false;
    },
    /** Called by the dialog after a successful save. */
    saved: () => {
      const callback = afterSave;
      afterSave = null;
      callback?.();
    },
  };
}
