/** Edge buttons of the mobile day view: null where there is no neighbour (arrow missing or disabled). */
export function dayNavigation(days: readonly unknown[], selectedIndex: number): { previous: number | null, next: number | null } {
  return {
    previous: selectedIndex > 0 ? selectedIndex - 1 : null,
    next: selectedIndex < days.length - 1 ? selectedIndex + 1 : null,
  };
}
