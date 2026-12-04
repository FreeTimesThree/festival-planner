import { computed, ref } from 'vue';
import type { MemberAddResultDto, MemberDto } from '~/composables/api-types';
import { MAX_MEMBERS_PER_REQUEST, MEMBER_ROLE } from '#shared/domain';
import type { MemberRole } from '#shared/domain';
import { errorMessageKey } from './error-message-key';
import { filterMembers, parseMemberList } from './member-list';

const errorKeyOf = (err: unknown) => errorMessageKey((err as { code?: unknown } | null)?.code as string | undefined);

export interface TeamApi {
  add: (eventId: string, addresses: string[], role: MemberRole) => Promise<MemberAddResultDto>
  setRole: (eventId: string, personId: string, role: MemberRole) => Promise<unknown>
  remove: (eventId: string, personId: string) => Promise<unknown>
  releaseLogin: (eventId: string, personId: string) => Promise<unknown>
  resendInvitation: (eventId: string, personId: string) => Promise<unknown>
}

/** Latest result of a removal, shown above the list. Without `deleted` the line offers Undo. */
export interface RemovalStatus {
  address: string
  /** Sign-ups deleted together with the member (0 when there were none). */
  deleted: number
}

/** Which row buttons a member has: the owner has none, a manager is first set back to helper before removal. */
export function memberActions(row: Pick<MemberDto, 'isOwner' | 'isManager' | 'loginStatus' | 'invitationStatus'>) {
  return {
    canChangeRole: !row.isOwner,
    canRemove: !row.isOwner && !row.isManager,
    canRelease: row.loginStatus !== 'ok',
    canResend: !row.isOwner && (row.invitationStatus === 'sent' || row.invitationStatus === 'failed'),
  };
}

/**
 * Actions of the team list: remove (one click, or after an in-row question when the member has sign-ups), undo,
 * role change and login release. Only the latest result is kept (status line or error); every new action clears it.
 * Each action returns true when the list must be reloaded.
 */
export function createTeamActions(options: { eventId: string, api: TeamApi }) {
  const { eventId, api } = options;
  const confirmingId = ref<string | null>(null);
  const busy = ref(false);
  const errorKey = ref<string | null>(null);
  const removal = ref<RemovalStatus | null>(null);

  function reset() {
    errorKey.value = null;
    removal.value = null;
  }

  async function run(action: () => Promise<void>): Promise<boolean> {
    if (busy.value) {
      return false;
    }
    busy.value = true;
    reset();
    try {
      await action();
      return true;
    }
    catch (err) {
      errorKey.value = errorKeyOf(err);
      return false;
    }
    finally {
      confirmingId.value = null;
      busy.value = false;
    }
  }

  /** Asks first for a member with sign-ups, removes at once otherwise. */
  async function requestRemove(member: MemberDto): Promise<boolean> {
    if (member.assignmentCount > 0) {
      reset();
      confirmingId.value = member.personId;
      return false;
    }
    return confirmRemove(member);
  }

  async function confirmRemove(member: MemberDto): Promise<boolean> {
    const count = member.assignmentCount;
    const ok = await run(async () => {
      await api.remove(eventId, member.personId);
      removal.value = { address: member.address, deleted: count };
    });
    return ok;
  }

  function cancelRemove() {
    confirmingId.value = null;
  }

  /** Adds the removed address again as helper; only offered when no sign-ups were deleted. */
  async function undo(): Promise<boolean> {
    const status = removal.value;
    if (!status || status.deleted > 0) {
      return false;
    }
    return run(async () => {
      await api.add(eventId, [status.address], MEMBER_ROLE.HELPER);
    });
  }

  function setRole(member: MemberDto, role: MemberRole): Promise<boolean> {
    return run(async () => {
      await api.setRole(eventId, member.personId, role);
    });
  }

  function release(member: MemberDto): Promise<boolean> {
    return run(async () => {
      await api.releaseLogin(eventId, member.personId);
    });
  }

  function resend(member: MemberDto): Promise<boolean> {
    return run(async () => {
      await api.resendInvitation(eventId, member.personId);
    });
  }

  return { confirmingId, busy, errorKey, removal, requestRemove, confirmRemove, cancelRemove, undo, setRole, release, resend };
}

/** Filter text and the rows it leaves; the filter is independent of the rows, so it survives a reload. */
export function createTeamFilter(rows: () => MemberDto[]) {
  const query = ref('');
  const shown = computed(() => filterMembers(rows(), query.value));
  const active = computed(() => query.value.trim() !== '');
  function clear() {
    query.value = '';
  }
  return { query, shown, active, clear };
}

/** Add form: the pasted text, its preview and the save. `result` holds the per-address outcome of the last save. */
export function createMemberAddForm(options: { eventId: string, api: Pick<TeamApi, 'add'> }) {
  const text = ref('');
  const role = ref<MemberRole>(MEMBER_ROLE.HELPER);
  const busy = ref(false);
  const errorKey = ref<string | null>(null);
  const result = ref<MemberAddResultDto | null>(null);
  const parsed = computed(() => parseMemberList(text.value));
  const canSave = computed(() =>
    !busy.value && parsed.value.entries.length > 0 && parsed.value.invalidAddresses.length === 0 && !parsed.value.overLimit);

  /** Why saving is not possible, as a key below `members.add.`; null when it is possible or the field is untouched. */
  const hintKey = computed(() => {
    if (parsed.value.overLimit) {
      return 'overLimit';
    }
    if (parsed.value.invalidAddresses.length > 0) {
      return 'invalidEntries';
    }
    return null;
  });

  /** True when saved (the field is emptied); `errorKey` says why not. */
  async function save(): Promise<boolean> {
    if (!canSave.value) {
      return false;
    }
    busy.value = true;
    errorKey.value = null;
    result.value = null;
    try {
      result.value = await options.api.add(options.eventId, parsed.value.validAddresses, role.value);
      text.value = '';
      return true;
    }
    catch (err) {
      errorKey.value = errorKeyOf(err);
      return false;
    }
    finally {
      busy.value = false;
    }
  }

  return { text, role, busy, errorKey, result, parsed, canSave, hintKey, limit: MAX_MEMBERS_PER_REQUEST, save };
}
