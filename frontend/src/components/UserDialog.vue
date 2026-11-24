<script setup>
import { ref, useTemplateRef } from 'vue';
import { Dialog, EmailInput, FormGroup, PasswordInput, TextInput, CheckBox } from '@cloudron/pankow';
import { post } from '../api.js';

const emit = defineEmits([ 'success' ]);

const dialog = useTemplateRef('dialog');
const form = useTemplateRef('form');

const busy = ref(false);
const errorMessage = ref('');
const email = ref('');
const username = ref('');
const displayName = ref('');
const password = ref('');
const admin = ref(false);
const isFormValid = ref(false);

function validateForm() {
  isFormValid.value = form.value ? form.value.checkValidity() : false;
}

async function onSubmit() {
  if (!form.value.reportValidity()) return;

  busy.value = true;
  errorMessage.value = '';

  const result = await post('/api/admin/users', {
    email: email.value.trim(),
    username: username.value.trim(),
    displayName: displayName.value.trim(),
    password: password.value,
    role: admin.value ? 'admin' : 'user'
  });

  busy.value = false;
  if (!result.ok) {
    errorMessage.value = result.message || 'Could not add user';
    return;
  }

  emit('success', result.body.id);
  dialog.value.close();
}

defineExpose({
  open() {
    busy.value = false;
    errorMessage.value = '';
    email.value = '';
    username.value = '';
    displayName.value = '';
    password.value = '';
    admin.value = false;
    dialog.value.open();
    setTimeout(validateForm, 100);
  }
});
</script>

<template>
  <Dialog ref="dialog"
    title="Add user"
    confirm-label="Add user"
    :confirm-busy="busy"
    :confirm-active="!busy && isFormValid"
    reject-style="secondary"
    reject-label="Cancel"
    :reject-active="!busy"
    @confirm="onSubmit()"
  >
    <form ref="form" autocomplete="off" @submit.prevent="onSubmit()" @input="validateForm()">
      <fieldset :disabled="busy">
        <input type="submit" style="display: none;" />
        <div v-if="errorMessage" class="error-label">{{ errorMessage }}</div>

        <FormGroup>
          <label for="userUsername">Username</label>
          <TextInput id="userUsername" v-model="username" required />
        </FormGroup>
        <FormGroup>
          <label for="userEmail">Email</label>
          <EmailInput id="userEmail" v-model="email" required />
        </FormGroup>
        <FormGroup>
          <label for="userDisplayName">Display name</label>
          <TextInput id="userDisplayName" v-model="displayName" />
        </FormGroup>
        <FormGroup>
          <label for="userPassword">Initial password</label>
          <PasswordInput id="userPassword" v-model="password" required minlength="8" />
          <small class="helper-text">There is no outgoing mail yet. Hand the password to the user.</small>
        </FormGroup>
        <CheckBox v-model="admin" label="Admin" />
      </fieldset>
    </form>
  </Dialog>
</template>
