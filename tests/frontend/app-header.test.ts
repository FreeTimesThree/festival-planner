import { mount } from '@vue/test-utils';
import { ref } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import AppHeader from '~/components/AppHeader.vue';

const nameOpen = ref(false);
vi.stubGlobal('useNameDialog', () => ({
  open: nameOpen,
  show: () => {
    nameOpen.value = true;
  },
  hide: () => {
    nameOpen.value = false;
  },
}));
const NameDialog = { template: '<div data-test="name-dialog" />' };
const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };

function render(props: { signedIn: boolean, eventId?: string | null, eventName?: string | null, area?: 'manager' | 'helper', nameMissing?: boolean }) {
  return mount(AppHeader, {
    props: { eventId: null, eventName: null, ...props },
    global: { mocks: { $t: (key: string) => key }, stubs: { NuxtLink, NameDialog } },
  });
}

describe('AppHeader', () => {
  it('shows the login link and no profile button when signed out', () => {
    const wrapper = render({ signedIn: false });
    expect(wrapper.get('[data-test="login"]').text()).toBe('auth.login');
    expect(wrapper.find('[data-test="profile-button"]').exists()).toBe(false);
  });

  it('shows the profile button with sign out when signed in', async () => {
    const wrapper = render({ signedIn: true, eventId: 'e1', eventName: 'Bike Fest' });
    expect(wrapper.find('[data-test="login"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('Bike Fest');
    expect(wrapper.html()).toContain('href="/manager/events/e1/stations"');
    await wrapper.get('[data-test="profile-button"]').trigger('click');
    await wrapper.get('[data-test="sign-out"]').trigger('click');
    expect(wrapper.emitted('signOut')).toHaveLength(1);
  });

  it('offers Home to the event list and names the event entry after the event', () => {
    const wrapper = render({ signedIn: true, eventId: 'e1', eventName: 'Bike Fest' });
    const links = wrapper.get('.desktop-nav').findAll('a');
    expect(links.map(a => a.attributes('href'))).toEqual([
      '/manager',
      '/manager/events/e1',
      '/manager/events/e1/stations',
      '/manager/events/e1/days',
      '/manager/events/e1/team',
      '/helper/events/e1',
    ]);
    expect(links[0]!.text()).toBe('nav.home');
    expect(links[1]!.text()).toBe('Bike Fest');
  });

  it('shows the helper menu in the helper area', () => {
    const wrapper = render({ signedIn: true, eventId: 'e1', eventName: 'Bike Fest', area: 'helper' });
    const links = wrapper.get('.desktop-nav').findAll('a');
    expect(links.map(a => a.attributes('href'))).toEqual(['/helper/events/e1', '/helper/events/e1/shifts']);
    expect(links.map(a => a.text())).toEqual(['nav.myShifts', 'nav.shifts']);
    expect(wrapper.text()).toContain('Bike Fest');
  });

  it('opens the name form from the profile menu and hints while the name is missing', async () => {
    nameOpen.value = false;
    const wrapper = render({ signedIn: true, nameMissing: true });
    await wrapper.get('[data-test="profile-button"]').trigger('click');
    expect(wrapper.get('[data-test="name-missing"]').text()).toBe('profile.nameMissing');
    expect(wrapper.find('[data-test="name-dialog"]').exists()).toBe(false);
    await wrapper.get('[data-test="my-name"]').trigger('click');
    expect(wrapper.find('[data-test="name-dialog"]').exists()).toBe(true);
  });
});
