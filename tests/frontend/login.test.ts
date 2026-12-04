import { mount, flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import LoginPage from '~/pages/login.vue';
import { browserLoginDeps, createLoginFlow } from '~/utils/login-flow';

const messages: Record<string, string> = { 'auth.signIn': 'Anmelden', 'auth.signInAs': 'Anmelden als {address}' };
const t = (key: string, params?: { address?: string }) => (messages[key] ?? key).replace('{address}', params?.address ?? '');

describe('login page with a mail link', () => {
  const requestCode = vi.fn();
  const verifyCode = vi.fn();
  const onSignedIn = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('definePageMeta', () => {});
    vi.stubGlobal('useLoginFlow', () => createLoginFlow(browserLoginDeps({ requestCode, verifyCode }, onSignedIn)));
    verifyCode.mockResolvedValue({ ok: true });
    window.location.hash = '#address=Anna@Example.org&code=k7qm-4txd';
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    requestCode.mockReset();
    verifyCode.mockReset();
    onSignedIn.mockReset();
    window.location.hash = '';
  });

  it('removes the fragment, sends nothing on load and posts once after the click', async () => {
    const replaceState = vi.spyOn(window.history, 'replaceState');
    const wrapper = mount(LoginPage, { global: { mocks: { $t: t } } });
    await flushPromises();

    expect(replaceState).toHaveBeenCalled();
    expect(window.location.hash).toBe('');
    expect(wrapper.get('[data-test="link-address"]').text()).toBe('Anmelden als anna@example.org');
    expect(verifyCode).not.toHaveBeenCalled();
    expect(requestCode).not.toHaveBeenCalled();

    await wrapper.get('[data-test="link-submit"]').trigger('submit');
    await flushPromises();

    expect(verifyCode).toHaveBeenCalledTimes(1);
    expect(verifyCode).toHaveBeenCalledWith('anna@example.org', 'K7QM4TXD');
    expect(onSignedIn).toHaveBeenCalledTimes(1);
  });

  it('removes a malformed fragment too and falls back to the manual path without a request', async () => {
    window.location.hash = '#address=nonsense&code=1';
    const wrapper = mount(LoginPage, { global: { mocks: { $t: t } } });
    await flushPromises();

    expect(window.location.hash).toBe('');
    expect(wrapper.find('[data-test="request-code"]').exists()).toBe(true);
    expect(verifyCode).not.toHaveBeenCalled();
  });
});
