<script setup>
import { ref, useTemplateRef } from 'vue';
import { EmailInput, PasswordInput, Dialog, FormGroup } from '@cloudron/pankow';
import { isValidEmail } from '@cloudron/pankow/utils';
import { post } from '../api.js';

const emit = defineEmits([ 'success' ]);

const dialog = useTemplateRef('dialog');
const formError = ref({});
const busy = ref(false);
const email = ref('');
const password = ref('');

const form = useTemplateRef('form');
const isFormValid = ref(false);

function checkValidity() {
  isFormValid.value = form.value ? form.value.checkValidity() : false;
  if (isFormValid.value && !isValidEmail(email.value)) isFormValid.value = false;
}

async function onSubmit() {
  if (!form.value.reportValidity()) return;

  busy.value = true;
  formError.value = {};

  const result = await post('/api/me/fallbackEmail', { fallbackEmail: email.value, password: password.value });
  if (!result.ok) {
    if (result.status === 400) formError.value.email = result.message;
    else if (result.status === 412) formError.value.password = result.message;
    else {
      formError.value.generic = result.message || 'Internal error';
      console.error('Failed to set recovery email', result.message);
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
  async open(currentEmail) {
    email.value = currentEmail || '';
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
    title="Change password recovery email"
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
        <input type="submit" style="display: none;"/>

        <div class="error-label" v-if="formError.generic">{{ formError.generic }}</div>

        <FormGroup :has-error="formError.email">
          <label>New email</label>
          <EmailInput v-model="email" required/>
          <div class="error-label" v-if="formError.email">{{ formError.email }}</div>
        </FormGroup>

        <FormGroup :has-error="formError.password">
          <label>Confirm with password</label>
          <PasswordInput v-model="password" required/>
          <div class="error-label" v-if="formError.password">{{ formError.password }}</div>
        </FormGroup>
      </fieldset>
    </form>
  </Dialog>
</template>
