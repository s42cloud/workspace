<script setup>
import { ref, useTemplateRef } from 'vue';
import { PasswordInput, Dialog, FormGroup } from '@cloudron/pankow';
import { post } from '../api.js';

const emit = defineEmits([ 'success' ]);

const dialog = useTemplateRef('dialog');
const formError = ref({});
const busy = ref(false);
const newPassword = ref('');
const newPasswordRepeat = ref('');
const password = ref('');

const form = useTemplateRef('form');
const isFormValid = ref(false);

function checkValidity() {
  isFormValid.value = form.value ? form.value.checkValidity() : false;
  if (isFormValid.value && newPasswordRepeat.value !== newPassword.value) isFormValid.value = false;
}

async function onSubmit() {
  if (!form.value.reportValidity()) return;

  busy.value = true;
  formError.value = {};

  const result = await post('/api/me/password', { password: password.value, newPassword: newPassword.value });
  if (!result.ok) {
    if (result.status === 400) formError.value.newPassword = result.message;
    else if (result.status === 412) formError.value.password = result.message;
    else {
      formError.value.generic = result.message || 'Internal error';
      console.error('Failed to set password', result.message);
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
  async open() {
    newPassword.value = '';
    newPasswordRepeat.value = '';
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
    title="Change password"
    confirm-label="Save"
    :confirm-active="!busy && isFormValid"
    :confirm-busy="busy"
    confirm-style="primary"
    reject-label="Cancel"
    :reject-active="!busy"
    reject-style="secondary"
    @confirm="onSubmit"
  >
    <form @submit.prevent="onSubmit" autocomplete="off" ref="form" @input="checkValidity()">
      <fieldset :disabled="busy">
        <input type="submit" style="display: none;">

        <div class="error-label" v-if="formError.generic">{{ formError.generic }}</div>

        <FormGroup :has-error="formError.newPassword">
          <label>New password</label>
          <PasswordInput v-model="newPassword" required/>
          <div class="error-label" v-if="formError.newPassword">{{ formError.newPassword }}</div>
        </FormGroup>

        <FormGroup :has-error="newPasswordRepeat.length !== 0 && newPassword !== newPasswordRepeat">
          <label>Repeat new password</label>
          <PasswordInput v-model="newPasswordRepeat" required/>
          <div class="error-label" v-if="newPasswordRepeat.length && newPassword !== newPasswordRepeat">Passwords don't match</div>
        </FormGroup>

        <FormGroup :has-error="formError.password">
          <label>Current password</label>
          <PasswordInput v-model="password" required/>
          <div class="error-label" v-if="formError.password">{{ formError.password }}</div>
        </FormGroup>
      </fieldset>
    </form>
  </Dialog>
</template>
