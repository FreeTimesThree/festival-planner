import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import MemberAddForm from '~/components/MemberAddForm.vue';
import TeamList from '~/components/TeamList.vue';
import type { MemberDto } from '~/composables/api-types';
import { errorMessageKey } from '~/utils/error-message-key';

const t = (key: string) => key;
const add = vi.fn();
const setRole = vi.fn();
const remove = vi.fn();
const releaseLogin = vi.fn();
const resendInvitation = vi.fn();
vi.stubGlobal('useMemberApi', () => ({ add, setRole, remove, releaseLogin, resendInvitation }));

const member = (address: string, over: Partial<MemberDto> = {}): MemberDto => ({
  personId: `id-${address}`, name: null, address, isManager: false, isOwner: false, assignmentCount: 0, loginStatus: 'ok', invitationStatus: 'none', ...over,
});
const renderList = (members: MemberDto[]) =>
  mount(TeamList, { props: { eventId: 'e1', members }, global: { mocks: { $t: t } } });
const renderForm = (startOpen = true, eventStatus: 'concept' | 'ongoing' | 'archived' = 'ongoing') => mount(MemberAddForm, { props: { eventId: 'e1', startOpen, eventStatus }, global: { mocks: { $t: t } } });

beforeEach(() => {
  vi.resetAllMocks();
});

describe('team list', () => {
  it('shows roles, no buttons for the owner, and the release action only when the status is not ok', () => {
    const wrapper = renderList([
      member('owner@x.de', { isOwner: true, isManager: true }),
      member('boss@x.de', { isManager: true }),
      member('help@x.de'),
      member('locked@x.de', { loginStatus: 'code_locked' }),
    ]);
    const rows = wrapper.findAll('[data-test="member-row"]');
    expect(rows.map(r => r.get('[data-test="member-role"]').text())).toEqual([
      'members.role.owner', 'members.role.manager', 'members.role.helper', 'members.role.helper',
    ]);
    expect(rows[0]!.findAll('button')).toHaveLength(0);
    expect(rows[1]!.find('[data-test="remove"]').exists()).toBe(false);
    expect(rows[1]!.find('[data-test="make-helper"]').exists()).toBe(true);
    expect(rows[2]!.find('[data-test="release"]').exists()).toBe(false);
    expect(rows[3]!.find('[data-test="release"]').exists()).toBe(true);
  });

  it('groups managers (owner included) and helpers, and hides a group that has no rows', async () => {
    const wrapper = renderList([
      member('owner@x.de', { isOwner: true, isManager: true }),
      member('boss@x.de', { isManager: true }),
      member('help@x.de'),
    ]);
    const rowsOf = (group: string) => wrapper.findAll(`[data-test="group-${group}"] [data-test="member-address"]`).map(r => r.text());
    expect(rowsOf('managers')).toEqual(['owner@x.de', 'boss@x.de']);
    expect(rowsOf('helpers')).toEqual(['help@x.de']);
    const group = wrapper.get('[data-test="group-managers"]');
    expect(wrapper.get(`#${group.attributes('aria-labelledby')}`).element.tagName).toBe('H2');
    await wrapper.get('[data-test="filter"]').setValue('help');
    expect(wrapper.find('[data-test="group-managers"]').exists()).toBe(false);
    expect(rowsOf('helpers')).toEqual(['help@x.de']);
  });

  it('shows the empty-list text only when there are no members at all', async () => {
    const empty = renderList([]);
    expect(empty.find('[data-test="no-members"]').exists()).toBe(true);
    const filled = renderList([member('a@x.de')]);
    expect(filled.find('[data-test="no-members"]').exists()).toBe(false);
    await filled.get('[data-test="filter"]').setValue('nobody');
    expect(filled.find('[data-test="no-match"]').exists()).toBe(true);
    expect(filled.find('[data-test="no-members"]').exists()).toBe(false);
  });

  it('shows the name only when entered', () => {
    const wrapper = renderList([member('a@x.de', { name: 'Anna' }), member('b@x.de')]);
    expect(wrapper.findAll('[data-test="member-name"]').map(n => n.text())).toEqual(['Anna']);
  });

  it('narrows by address or name and shows the empty state', async () => {
    const wrapper = renderList([member('a@x.de', { name: 'Anna' }), member('b@x.de', { name: 'Berta' })]);
    await wrapper.get('[data-test="filter"]').setValue('BERT');
    expect(wrapper.findAll('[data-test="member-row"]')).toHaveLength(1);
    await wrapper.get('[data-test="filter"]').setValue('nobody');
    expect(wrapper.find('[data-test="no-match"]').exists()).toBe(true);
    await wrapper.get('[data-test="filter-clear"]').trigger('click');
    expect(wrapper.findAll('[data-test="member-row"]')).toHaveLength(2);
  });

  it('removes a member without sign-ups at once, keeps the filter and offers undo', async () => {
    remove.mockResolvedValue(undefined);
    add.mockResolvedValue({ added: 1, promoted: 0, alreadyMember: 0, results: [] });
    const wrapper = renderList([member('a@x.de'), member('ab@x.de'), member('c@x.de')]);
    await wrapper.get('[data-test="filter"]').setValue('a');
    await wrapper.findAll('[data-test="remove"]')[0]!.trigger('click');
    await flushPromises();
    expect(remove).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledWith('e1', 'id-a@x.de');
    expect(wrapper.emitted('refresh')).toHaveLength(1);
    expect((wrapper.get('[data-test="filter"]').element as HTMLInputElement).value).toBe('a');
    expect(wrapper.get('[data-test="removed"]').text()).toContain('members.removed');
    await wrapper.get('[data-test="undo"]').trigger('click');
    await flushPromises();
    expect(add).toHaveBeenCalledWith('e1', ['a@x.de'], 'helper');
    expect(wrapper.find('[data-test="removed"]').exists()).toBe(false);
  });

  it('asks first for a member with sign-ups; cancel makes no call, confirm removes without undo', async () => {
    remove.mockResolvedValue(undefined);
    const wrapper = renderList([member('a@x.de', { assignmentCount: 3 })]);
    await wrapper.get('[data-test="remove"]').trigger('click');
    expect(remove).not.toHaveBeenCalled();
    expect(wrapper.find('[data-test="remove-confirm"]').exists()).toBe(true);
    await wrapper.get('[data-test="remove-cancel"]').trigger('click');
    expect(remove).not.toHaveBeenCalled();
    expect(wrapper.find('[data-test="remove-confirm"]').exists()).toBe(false);

    await wrapper.get('[data-test="remove"]').trigger('click');
    await wrapper.get('[data-test="remove-cancel"]').trigger('keydown', { key: 'Escape' });
    expect(wrapper.find('[data-test="remove-confirm"]').exists()).toBe(false);

    await wrapper.get('[data-test="remove"]').trigger('click');
    await wrapper.get('[data-test="remove-confirm"]').trigger('click');
    await flushPromises();
    expect(remove).toHaveBeenCalledTimes(1);
    expect(wrapper.get('[data-test="removed-with-signups"]').text()).toContain('members.removedWithSignups');
    expect(wrapper.find('[data-test="undo"]').exists()).toBe(false);
  });

  it('shows the message of the API code for a refused removal and does not reload', async () => {
    remove.mockRejectedValue({ code: 'owner_protected' });
    const wrapper = renderList([member('a@x.de')]);
    await wrapper.get('[data-test="remove"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toBe('errors.owner_protected');
    expect(wrapper.emitted('refresh')).toBeUndefined();
  });

  it('changes the role and releases a login through the API', async () => {
    setRole.mockResolvedValue({});
    releaseLogin.mockResolvedValue(undefined);
    const wrapper = renderList([member('a@x.de', { loginStatus: 'code_locked' })]);
    await wrapper.get('[data-test="make-manager"]').trigger('click');
    await flushPromises();
    expect(setRole).toHaveBeenCalledWith('e1', 'id-a@x.de', 'manager');
    await wrapper.get('[data-test="release"]').trigger('click');
    await flushPromises();
    expect(releaseLogin).toHaveBeenCalledWith('e1', 'id-a@x.de');
  });
});

describe('invitation status in the team list', () => {
  it('shows the status as text, nothing for none and for the owner', () => {
    const wrapper = renderList([
      member('owner@x.de', { isOwner: true, isManager: true, invitationStatus: 'sent' }),
      member('a@x.de'),
      member('b@x.de', { invitationStatus: 'queued' }),
      member('c@x.de', { invitationStatus: 'sent' }),
      member('d@x.de', { invitationStatus: 'failed' }),
    ]);
    const texts = wrapper.findAll('[data-test="member-row"]').map(r => r.find('[data-test="invitation-status"]').exists() ? r.get('[data-test="invitation-status"]').text() : null);
    expect(texts).toEqual([null, null, 'members.invitationStatus.queued', 'members.invitationStatus.sent', 'members.invitationStatus.failed']);
  });

  it('offers Send again for sent and failed only, not for the owner', () => {
    const wrapper = renderList([
      member('owner@x.de', { isOwner: true, isManager: true, invitationStatus: 'sent' }),
      member('a@x.de'),
      member('b@x.de', { invitationStatus: 'queued' }),
      member('c@x.de', { invitationStatus: 'sent' }),
      member('d@x.de', { invitationStatus: 'failed' }),
    ]);
    expect(wrapper.findAll('[data-test="member-row"]').map(r => r.find('[data-test="resend"]').exists())).toEqual([false, false, false, true, true]);
  });

  it('resends through the API and reloads the list', async () => {
    resendInvitation.mockResolvedValue({ invitationStatus: 'queued' });
    const wrapper = renderList([member('c@x.de', { invitationStatus: 'sent' })]);
    await wrapper.get('[data-test="resend"]').trigger('click');
    await flushPromises();
    expect(resendInvitation).toHaveBeenCalledWith('e1', 'id-c@x.de');
    expect(wrapper.emitted('refresh')).toHaveLength(1);
  });

  it('shows the message of the API code for a refused resend and does not reload', async () => {
    resendInvitation.mockRejectedValue({ code: 'invitation_not_allowed' });
    const wrapper = renderList([member('c@x.de', { invitationStatus: 'failed' })]);
    await wrapper.get('[data-test="resend"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toBe('errors.invitation_not_allowed');
    expect(wrapper.emitted('refresh')).toBeUndefined();
  });
});

describe('member add form', () => {
  it('shows the notice that fits the event status', () => {
    expect(renderForm(true, 'ongoing').get('[data-test="notice"]').text()).toBe('members.add.notice.ongoing');
    expect(renderForm(true, 'concept').get('[data-test="notice"]').text()).toBe('members.add.notice.concept');
    expect(renderForm(true, 'archived').find('[data-test="notice"]').exists()).toBe(false);
  });

  it('starts open for an empty team and closed otherwise', async () => {
    expect(renderForm(true).get('[data-test="add-details"]').attributes('open')).toBeDefined();
    const closed = renderForm(false);
    expect(closed.get('[data-test="add-details"]').attributes('open')).toBeUndefined();
  });

  it('shows valid and invalid counts and blocks saving while entries are invalid', async () => {
    const wrapper = renderForm();
    expect(wrapper.get('[data-test="save"]').attributes('disabled')).toBeDefined();
    await wrapper.get('[data-test="addresses"]').setValue('Foo <a@x.de>, typo');
    expect(wrapper.get('[data-test="valid-count"]').text()).toBe('members.add.valid');
    expect(wrapper.get('[data-test="invalid-list"]').text()).toBe('typo');
    expect(wrapper.get('[data-test="save"]').attributes('disabled')).toBeDefined();
    await wrapper.get('[data-test="addresses"]').setValue('a@x.de');
    expect(wrapper.get('[data-test="save"]').attributes('disabled')).toBeUndefined();
  });

  it('blocks saving above 1000 distinct addresses', async () => {
    const wrapper = renderForm();
    const list = (n: number) => Array.from({ length: n }, (_, i) => `p${i}@x.de`).join('\n');
    await wrapper.get('[data-test="addresses"]').setValue(list(1001));
    expect(wrapper.get('[data-test="save"]').attributes('disabled')).toBeDefined();
    expect(wrapper.find('[data-test="hint"]').exists()).toBe(true);
    await wrapper.get('[data-test="addresses"]').setValue(list(1000));
    expect(wrapper.get('[data-test="save"]').attributes('disabled')).toBeUndefined();
  });

  it('saves the chosen role, shows the result per address and reports the list as saved', async () => {
    add.mockResolvedValue({ added: 1, promoted: 0, alreadyMember: 0, results: [{ address: 'a@x.de', personId: 'p', result: 'added' }] });
    const wrapper = renderForm();
    await wrapper.get('[data-test="role-manager"]').setValue(true);
    await wrapper.get('[data-test="addresses"]').setValue('A@x.de');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(add).toHaveBeenCalledWith('e1', ['a@x.de'], 'manager');
    expect(wrapper.get('[data-test="result-row"]').text()).toContain('members.add.resultOf.added');
    expect(wrapper.emitted('saved')).toHaveLength(1);
  });

  it('shows the message of an API code and keeps the text', async () => {
    add.mockRejectedValue({ code: 'event_archived' });
    const wrapper = renderForm();
    await wrapper.get('[data-test="addresses"]').setValue('a@x.de');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(wrapper.get('[data-test="error"]').text()).toBe('errors.event_archived');
    expect((wrapper.get('[data-test="addresses"]').element as HTMLTextAreaElement).value).toBe('a@x.de');
  });
});

describe('error message keys of members', () => {
  it('maps the member codes to their own message', () => {
    for (const code of ['owner_protected', 'member_is_manager', 'too_many_members', 'invalid_address', 'member_not_found', 'forbidden', 'event_archived', 'invitation_not_allowed']) {
      expect(errorMessageKey(code)).toBe(`errors.${code}`);
    }
  });
});
