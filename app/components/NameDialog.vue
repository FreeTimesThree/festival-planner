<script setup lang="ts">
import { onMounted, ref } from 'vue';
import NameForm from '~/components/NameForm.vue';
import { closeDialog, isBackdropClick, openDialog } from '~/utils/dialog-control';

// Dialog around the name form. The host mounts it (`v-if`) and unmounts it on `closed`.
const emit = defineEmits<{ closed: [] }>();

const { person } = useSession();
const nameDialog = useNameDialog();
const dialog = ref<HTMLDialogElement | null>(null);
let finished = false;

onMounted(() => openDialog(dialog.value));

function finish() {
  if (finished) {
    return;
  }
  finished = true;
  emit('closed');
  closeDialog(dialog.value);
}

function onSaved() {
  nameDialog.saved();
  finish();
}

function onBackdrop(e: MouseEvent) {
  if (isBackdropClick(e)) {
    finish();
  }
}
</script>

<template>
  <dialog
    ref="dialog"
    class="dialog"
    data-test="name-dialog"
    aria-labelledby="name-dialog-title"
    @cancel.prevent="finish"
    @close="finish"
    @click="onBackdrop"
  >
    <h2
      id="name-dialog-title"
      class="h3"
    >
      {{ $t('profile.nameForm.title') }}
    </h2>
    <NameForm
      :name="person?.name ?? null"
      @saved="onSaved"
      @cancelled="finish"
    />
  </dialog>
</template>

<style scoped>
.dialog {
  position: fixed;
  inset: auto 0 0;
  width: 100%;
  max-width: none;
  max-height: 90dvh;
  margin: 0;
  padding: var(--spacing-lg);
  padding-bottom: calc(var(--spacing-lg) + env(safe-area-inset-bottom, 0px));
  overflow-y: auto;
  border: 0;
  border-radius: var(--radius) var(--radius) 0 0;
  background: var(--color-surface);
  color: var(--color-text);
  box-shadow: var(--shadow-soft);
}

.dialog::backdrop {
  background: rgb(0 0 0 / 0.45);
}

.dialog h2 {
  margin-bottom: var(--spacing-md);
}

@media (min-width: 40rem) {
  .dialog {
    inset: 0;
    width: min(32rem, 100% - 2 * var(--spacing-lg));
    margin: auto;
    border-radius: var(--radius);
  }
}
</style>
