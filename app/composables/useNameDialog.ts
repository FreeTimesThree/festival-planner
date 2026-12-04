/** Whether the name dialog is open; shared so the header, the team page and the event list can open the same one. */
export function useNameDialog() {
  const open = useState<boolean>('name-dialog-open', () => false)
  return {
    open,
    show: () => {
      open.value = true
    },
    hide: () => {
      open.value = false
    },
  }
}
