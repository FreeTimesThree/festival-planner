import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import AppHeader from '~/components/AppHeader.vue'

const messages: Record<string, string> = {
  'common.appTitle': 'Festival Planner',
  'auth.login': 'Anmelden',
  'auth.signOut': 'Abmelden',
  'nav.stations': 'Stationen',
}
const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' }

function render(props: { signedIn: boolean, eventId?: string | null, eventName?: string | null }) {
  return mount(AppHeader, {
    props: { eventId: null, eventName: null, ...props },
    global: { mocks: { $t: (key: string) => messages[key] ?? key }, stubs: { NuxtLink } },
  })
}

describe('AppHeader', () => {
  it('shows the login link and no profile button when signed out', () => {
    const wrapper = render({ signedIn: false })
    expect(wrapper.get('[data-test="login"]').text()).toBe('Anmelden')
    expect(wrapper.find('[data-test="profile-button"]').exists()).toBe(false)
  })

  it('shows the profile button with sign out when signed in', async () => {
    const wrapper = render({ signedIn: true, eventId: 'e1', eventName: 'Bike Fest' })
    expect(wrapper.find('[data-test="login"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('Bike Fest')
    expect(wrapper.html()).toContain('href="/manager/events/e1/stations"')
    await wrapper.get('[data-test="profile-button"]').trigger('click')
    await wrapper.get('[data-test="sign-out"]').trigger('click')
    expect(wrapper.emitted('signOut')).toHaveLength(1)
  })

  it('offers Home to the event list and names the event entry after the event', () => {
    const wrapper = render({ signedIn: true, eventId: 'e1', eventName: 'Bike Fest' })
    const links = wrapper.get('.desktop-nav').findAll('a')
    expect(links.map(a => a.attributes('href'))).toEqual([
      '/manager',
      '/manager/events/e1',
      '/manager/events/e1/stations',
      '/manager/events/e1/days',
    ])
    expect(links[0]!.text()).toBe('nav.home')
    expect(links[1]!.text()).toBe('Bike Fest')
  })
})
