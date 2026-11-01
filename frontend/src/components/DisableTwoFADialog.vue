<script setup>
import { ref, useTemplateRef } from 'vue';
import { PasswordInput, Dialog, FormGroup } from '@cloudron/pankow';
import { post } from '../api.js';

const emit = defineEmits([ 'success' ]);

const dialog = useTemplateRef('dialog');
const formError = ref({});
const busy = ref(false);
const password = ref('');
const twoFAMethod = ref('totp');

const form = useTemplateRef('form');
const isFormValid = ref(false);

function checkValidity() {
  isFormValid.value = form.value ? form.value.checkValidity() : false;
}

async function onSubmit() {
  if (!form.value.reportValidity()) return;

  busy.value = true;
  formError.value = {};

  const path = twoFAMethod.value === 'passkey' ? '/api/me/passkey/disable' : '/api/me/totp/disable';
  const result = await post(path, { password: password.value });
  if (!result.ok) {
    if (result.status === 412) {
      password.value = '';
      formError.value.password = result.message;
      setTimeout(() => document.getElementById('passwordInput')?.focus(), 0);
    } else {
      formError.value.generic = result.message || 'Internal error';
      console.error('Failed to disable 2FA', result.message);
    }

    busy.value = false;
    return;
  }

  emit('success');
  dialog.value.close();

  busy.value = false;
  formError.value = {};
}

defineExpose({
  async open(method = 'totp') {
    twoFAMethod.value = method;
    password.value = '';
    busy.value = false;
    formError.value = {};
    dialog.value.open();

    setTimeout(checkValidity, 100);
  }
});
</script>

<template>
  <Dialog ref="dialog"
    :title="twoFAMethod === 'totp' ? 'Disable TOTP' : 'Disable passkey'"
    confirm-label="Disable"
    :confirm-active="!busy && isFormValid"
    :confirm-busy="busy"
    confirm-style="danger"
    reject-label="Cancel"
    :reject-active="!busy"
    reject-style="secondary"
    @confirm="onSubmit"
  >
    <form @submit.prevent="onSubmit" autocomplete="off" ref="form" @input="checkValidity()">
      <fieldset :disabled="busy">
        <input type="submit" style="display: none;">

        <div class="error-label" v-if="formError.generic">{{ formError.generic }}</div>

        <FormGroup :has-error="formError.password">
          <label>Password</label>
          <PasswordInput v-model="password" required id="passwordInput"/>
          <div class="error-label" v-if="formError.password">{{ formError.password }}</div>
        </FormGroup>
      </fieldset>
    </form>
  </Dialog>
</template>
