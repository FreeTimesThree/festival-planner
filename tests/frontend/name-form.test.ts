import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import NameForm from '~/components/NameForm.vue';
import { personNameSchema } from '#shared/schemas';
import { validatePersonName } from '~/utils/name-form';
import { shouldOfferName } from '~/utils/name-offer';

const setName = vi.fn();
const refresh = vi.fn();
vi.stubGlobal('useProfileApi', () => ({ setName }));
vi.stubGlobal('useSession', () => ({ refresh }));

describe('shouldOfferName', () => {
  it('offers to an owner without a name who was not asked yet', () => {
    expect(shouldOfferName({ name: null, isOwner: true, alreadyOffered: false })).toBe(true);
  });
  it.each([
    { name: 'Anna', isOwner: true, alreadyOffered: false },
    { name: null, isOwner: true, alreadyOffered: true },
    { name: null, isOwner: false, alreadyOffered: false },
  ])('does not offer for %o', (input) => {
    expect(shouldOfferName(input)).toBe(false);
  });
});

describe('validatePersonName', () => {
  it('refuses an empty or blank name', () => {
    expect(validatePersonName('').errorKey).toBe('profile.nameForm.error.nameRequired');
    expect(validatePersonName('   ').errorKey).toBe('profile.nameForm.error.nameRequired');
  });
  it('refuses 101 characters and accepts 100', () => {
    expect(validatePersonName('a'.repeat(101)).errorKey).toBe('profile.nameForm.error.nameTooLong');
    expect(validatePersonName('a'.repeat(100)).errorKey).toBeNull();
  });
  it('agrees with personNameSchema on sample inputs (the form mirrors the schema without importing it)', () => {
    const samples = ['', ' ', '   ', 'a', ' Anna ', 'Anna Schmidt', 'a'.repeat(100), ' ' + 'a'.repeat(100) + ' ', 'a'.repeat(101), 'ä'.repeat(100), '\t\n'];
    for (const raw of samples) {
      const result = validatePersonName(raw);
      const parsed = personNameSchema.safeParse(raw);
      expect(result.errorKey === null, JSON.stringify(raw)).toBe(parsed.success);
      if (parsed.success) {
        expect(result.value).toBe(parsed.data);
      }
    }
  });
});

describe('name form', () => {
  const render = (name: string | null = null) =>
    mount(NameForm, { props: { name }, global: { mocks: { $t: (key: string) => key } } });

  it('sends the trimmed name, refreshes the session and reports saved', async () => {
    setName.mockResolvedValueOnce({});
    const wrapper = render();
    await wrapper.get('[data-test="name"]').setValue('  Anna  ');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(setName).toHaveBeenLastCalledWith('Anna');
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(wrapper.emitted('saved')).toHaveLength(1);
  });

  it('refuses a too long name with a message and sends nothing', async () => {
    setName.mockClear();
    const wrapper = render();
    await wrapper.get('[data-test="name"]').setValue('a'.repeat(101));
    expect(wrapper.get('[data-test="name-error"]').text()).toBe('profile.nameForm.error.nameTooLong');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(setName).not.toHaveBeenCalled();
  });

  it('shows the alias hint always and the server error as a message', async () => {
    setName.mockRejectedValueOnce({ code: 'unauthenticated' });
    const wrapper = render('Anna');
    expect(wrapper.get('[data-test="name-hint"]').text()).toBe('profile.nameForm.hint');
    await wrapper.get('[data-test="name"]').setValue('Bea');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(wrapper.get('[data-test="error"]').text()).toBe('errors.unauthenticated');
    expect(wrapper.emitted('saved')).toBeUndefined();
  });
});
