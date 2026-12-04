<script setup lang="ts">
import { onMounted } from 'vue';
import { LOGIN_STEP } from '~/utils/login-flow';

definePageMeta({ public: true });

const flow = useLoginFlow();
const { step, address, codeDisplay, error, codeSent, busy } = flow;

// The fragment is only available in the browser; reading it sends nothing.
onMounted(flow.init);
</script>

<template>
  <main class="page login">
    <h1>{{ $t('auth.title') }}</h1>

    <form
      v-if="step === LOGIN_STEP.LINK"
      class="stack"
      autocomplete="off"
      @submit.prevent="flow.signInWithLink"
    >
      <p data-test="link-address">
        {{ $t('auth.signInAs', { address }) }}
      </p>
      <button
        type="submit"
        class="button"
        data-test="link-submit"
        :disabled="busy"
      >
        {{ $t('auth.signIn') }}
      </button>
      <button
        type="button"
        class="link-button"
        @click="flow.useManualPath"
      >
        {{ $t('auth.otherAddress') }}
      </button>
    </form>

    <form
      v-else-if="step === LOGIN_STEP.ADDRESS"
      class="stack"
      autocomplete="off"
      @submit.prevent="flow.requestCode"
    >
      <label for="login-address">{{ $t('auth.address') }}</label>
      <input
        id="login-address"
        v-model="address"
        type="email"
        name="email"
        autocomplete="off"
        inputmode="email"
        autocapitalize="none"
        required
      >
      <button
        type="submit"
        class="button"
        data-test="request-code"
        :disabled="busy"
      >
        {{ $t('auth.sendCode') }}
      </button>
    </form>

    <form
      v-else
      class="stack"
      autocomplete="off"
      @submit.prevent="flow.signInWithCode"
    >
      <p
        v-if="codeSent"
        role="status"
        data-test="code-sent"
      >
        {{ $t('auth.codeSent') }}
      </p>
      <label for="login-code">{{ $t('auth.code') }}</label>
      <input
        id="login-code"
        v-model="codeDisplay"
        type="text"
        name="code"
        class="code-input"
        autocomplete="off"
        autocapitalize="characters"
        autocorrect="off"
        spellcheck="false"
        placeholder="XXXX-XXXX"
        required
      >
      <button
        type="submit"
        class="button"
        data-test="code-submit"
        :disabled="busy"
      >
        {{ $t('auth.signIn') }}
      </button>
    </form>

    <p
      v-if="error"
      class="error"
      role="alert"
      data-test="error"
    >
      {{ $t(`auth.error.${error}`) }}
    </p>
  </main>
</template>

<style scoped>
.login {
  max-width: 28rem;
  margin-inline: auto;
}

.stack {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md);
}

input {
  min-height: var(--tap-target);
  padding: 0 var(--spacing-md);
  border: 1px solid var(--color-border);
  border-radius: var(--radius);
}

.code-input {
  letter-spacing: 0.15em;
  text-transform: uppercase;
}

.button {
  min-height: var(--tap-target);
  border: 0;
  border-radius: var(--radius);
  background: var(--color-primary);
  color: var(--color-on-primary);
}

.button:disabled {
  opacity: 0.6;
}

.link-button {
  min-height: var(--tap-target);
  border: 0;
  background: none;
  color: var(--color-primary-strong);
  text-decoration: underline;
}

.error {
  margin-top: var(--spacing-md);
  color: var(--color-danger);
}
</style>
