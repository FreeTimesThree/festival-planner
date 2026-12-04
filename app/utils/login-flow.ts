import { computed, ref } from 'vue';
import { CODE_LENGTH, formatCode, normalizeCode } from '#shared/domain';

/** Server calls the login page needs (`useAuthApi` implements them). */
export interface LoginApi {
  requestCode: (address: string) => Promise<unknown>
  verifyCode: (address: string, code: string) => Promise<unknown>
}

export interface LoginDeps {
  api: LoginApi
  /** The current URL fragment, including the leading `#` (or empty). */
  readHash: () => string
  /** Removes the fragment from the address bar. */
  clearHash: () => void
  /** Called after a successful sign-in (reload the session, go to the manager area). */
  onSignedIn: () => Promise<void> | void
}

export const LOGIN_STEP = { LINK: 'link', ADDRESS: 'address', CODE: 'code' } as const;
export type LoginStep = (typeof LOGIN_STEP)[keyof typeof LOGIN_STEP];

export const LOGIN_ERROR = { INVALID_ADDRESS: 'invalidAddress', INVALID_CODE: 'invalidCode', TOO_MANY: 'tooMany', GENERIC: 'generic' } as const;
export type LoginError = (typeof LOGIN_ERROR)[keyof typeof LOGIN_ERROR];

/**
 * Light client-side address check (trimmed, lower-cased, one `@`, a dot in the domain). The server validates for real;
 * `#shared/schemas` is not imported here because its Zod build carries `http://[${e}]`, which `pnpm check:build` rejects.
 */
export function normalizeAddress(input: string): string | null {
  const address = input.trim().toLowerCase();
  return address.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) ? address : null;
}

/** `address` and `code` from the mail link fragment (`#address=…&code=…`); null unless both are well-formed. */
export function parseLoginFragment(hash: string): { address: string, code: string } | null {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const address = normalizeAddress(params.get('address') ?? '');
  const code = normalizeCode(params.get('code') ?? '');
  return address && code ? { address, code } : null;
}

/** Keeps only letters and digits, upper-cased, at most 8, shown as `XXXX-XXXX` (input ignores case, spaces and hyphens). */
export function formatCodeInput(raw: string): string {
  const chars = raw.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, CODE_LENGTH);
  return chars.length > 4 ? formatCode(chars) : chars;
}

function errorFor(err: unknown): LoginError {
  // `ApiError` from the api client, read by its `code` (importing it would pull Nuxt auto-imports into the tests' typecheck).
  const code = (err as { code?: unknown } | null)?.code;
  if (code === 'too_many_requests') {
    return LOGIN_ERROR.TOO_MANY;
  }
  if (code === 'invalid_code') {
    return LOGIN_ERROR.INVALID_CODE;
  }
  return LOGIN_ERROR.GENERIC;
}

/**
 * State and actions of the login page. `init` reads and removes the fragment but sends nothing:
 * only `signInWithLink` (the click) posts the code from the mail link.
 */
export function createLoginFlow(deps: LoginDeps) {
  const step = ref<LoginStep>(LOGIN_STEP.ADDRESS);
  const address = ref('');
  const codeInput = ref('');
  const error = ref<LoginError | null>(null);
  const codeSent = ref(false);
  const busy = ref(false);
  // Held in memory only, never persisted.
  let linkCode = '';

  const codeDisplay = computed({
    get: () => codeInput.value,
    set: (value: string) => {
      codeInput.value = formatCodeInput(value);
    },
  });

  function init() {
    const hash = deps.readHash();
    if (!hash) {
      return;
    }
    deps.clearHash(); // at once, also when the values are malformed
    const parsed = parseLoginFragment(hash);
    if (!parsed) {
      return;
    }
    address.value = parsed.address;
    linkCode = parsed.code;
    step.value = LOGIN_STEP.LINK;
  }

  async function guarded(action: () => Promise<void>) {
    if (busy.value) {
      return;
    }
    busy.value = true;
    error.value = null;
    try {
      await action();
    }
    catch (err) {
      error.value = errorFor(err);
    }
    finally {
      busy.value = false;
    }
  }

  async function finish(addr: string, code: string) {
    await deps.api.verifyCode(addr, code);
    linkCode = '';
    await deps.onSignedIn();
  }

  const signInWithLink = () => guarded(() => finish(address.value, linkCode));

  /** Switches from the link view to the manual path (another address). */
  function useManualPath() {
    linkCode = '';
    address.value = '';
    error.value = null;
    step.value = LOGIN_STEP.ADDRESS;
  }

  const requestCode = () => guarded(async () => {
    const normalized = normalizeAddress(address.value);
    if (!normalized) {
      error.value = LOGIN_ERROR.INVALID_ADDRESS;
      return;
    }
    address.value = normalized;
    await deps.api.requestCode(normalized);
    codeSent.value = true; // the same neutral answer for every address
    step.value = LOGIN_STEP.CODE;
  });

  const signInWithCode = () => guarded(async () => {
    const code = normalizeCode(codeInput.value);
    if (!code) {
      error.value = LOGIN_ERROR.INVALID_CODE;
      return;
    }
    await finish(address.value, code);
  });

  return { step, address, codeDisplay, error, codeSent, busy, init, signInWithLink, useManualPath, requestCode, signInWithCode };
}

/** The wiring for a real browser: fragment from `location`, removed with `history.replaceState`. */
export function browserLoginDeps(api: LoginApi, onSignedIn: LoginDeps['onSignedIn']): LoginDeps {
  return {
    api,
    onSignedIn,
    readHash: () => window.location.hash,
    clearHash: () => window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search),
  };
}
