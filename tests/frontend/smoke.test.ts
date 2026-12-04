import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import IndexPage from '~/pages/index.vue';

describe('frontend test setup', () => {
  it('mounts an SFC from app/ with a stubbed $t', () => {
    const messages: Record<string, string> = { 'start.title': 'Titel', 'start.intro': 'Einleitung' };
    const wrapper = mount(IndexPage, { global: { mocks: { $t: (key: string) => messages[key] ?? key } } });
    expect(wrapper.get('h1').text()).toBe('Titel');
    expect(wrapper.get('p').text()).toBe('Einleitung');
  });
});
