<script setup>

import { ref, useTemplateRef } from 'vue';
import { Dialog, EmailInput, FormGroup, CheckBox } from '@cloudron/pankow';
import UsersModel from '../models/UsersModel.js';
import { requestError } from '../utils.js';

const emit = defineEmits([ 'success' ]);

const usersModel = UsersModel.create();

const dialog = useTemplateRef('dialog');
const form = useTemplateRef('form');

const busy = ref(false);
const formError = ref({});
const email = ref('');
const sendInvite = ref(true);

const isFormValid = ref(false);
function validateForm() {
  isFormValid.value = form.value ? form.value.checkValidity() : false;
}

async function onSubmit() {
  if (!form.value.reportValidity()) return;

  busy.value = true;
  formError.value = {};

  const [error, result] = await usersModel.add({ email: email.value });
  if (error) {
    const message = requestError('', error);
    if (error.status === 409) {
      if (message.toLowerCase().indexOf('email') !== -1) {
        formError.value.email = 'Email already taken';
      } else {
        formError.value.generic = message || 'Internal error';
      }
    } else if (error.status === 400) {
      if (message.toLowerCase().indexOf('email') !== -1) {
        formError.value.email = message;
      } else {
        formError.value.generic = message || 'Internal error';
      }
    } else {
      formError.value.generic = message || 'Internal error';
    }
    busy.value = false;
    return;
  }

  if (sendInvite.value) {
    const [inviteError] = await usersModel.sendInviteEmail(result.id, email.value);
    if (inviteError) {
      formError.value.generic = requestError('Could not send invite email', inviteError);
      busy.value = false;
      return;
    }
  }

  emit('success', result.id);
  dialog.value.close();
  busy.value = false;
}

defineExpose({
  open() {
    busy.value = false;
    formError.value = {};
    email.value = '';
    sendInvite.value = true;

    dialog.value.open();

    setTimeout(validateForm, 100); // update state of the confirm button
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
    <form @submit.prevent="onSubmit()" autocomplete="off" ref="form" @input="validateForm()">
      <fieldset :disabled="busy">
        <input type="submit" style="display: none;" />

        <div class="error-label" v-if="formError.generic">{{ formError.generic }}</div>

        <FormGroup :has-error="!!formError.email">
          <label for="emailInput">Email</label>
          <EmailInput id="emailInput" v-model="email" required />
          <div class="error-label" v-if="formError.email">{{ formError.email }}</div>
        </FormGroup>

        <CheckBox v-model="sendInvite" label="Send invite email" />
      </fieldset>
    </form>
  </Dialog>
</template>
