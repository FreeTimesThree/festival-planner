import { describe, expect, it } from 'vitest';
import { helperMenu, isHelperPath } from '~/utils/helper-menu';
import { managerMenu } from '~/utils/manager-menu';

describe('helperMenu', () => {
  it('links My shifts and Shifts of the event', () => {
    expect(helperMenu('e1', 'Bike Fest')).toEqual([
      { labelKey: 'nav.myShifts', to: '/helper/events/e1' },
      { labelKey: 'nav.shifts', to: '/helper/events/e1/shifts' },
    ]);
  });

  it('encodes the event id', () => {
    expect(helperMenu('a/b c').map(e => e.to)).toEqual(['/helper/events/a%2Fb%20c', '/helper/events/a%2Fb%20c/shifts']);
  });

  it('is empty without an event', () => {
    expect(helperMenu(null)).toEqual([]);
  });

  it('detects helper paths', () => {
    expect(isHelperPath('/helper/events/e1')).toBe(true);
    expect(isHelperPath('/manager/events/e1')).toBe(false);
    expect(isHelperPath('/helperx')).toBe(false);
  });
});

describe('managerMenu', () => {
  it('ends with the helper view of the event', () => {
    expect(managerMenu('a b').at(-1)).toEqual({ labelKey: 'nav.myShifts', to: '/helper/events/a%20b' });
  });
});
