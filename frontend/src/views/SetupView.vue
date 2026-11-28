<script setup>
import { ref } from 'vue';
import { Button, EmailInput, FormGroup, PasswordInput, TextInput } from '@cloudron/pankow';
import DomainSetup from '../components/DomainSetup.vue';
import { post } from '../api.js';

// The first run wizard on http://<server ip>: create the admin, then set the domain

const props = defineProps({
  step: { type: String, required: true }
});

const emit = defineEmits([ 'admin-created' ]);

const displayName = ref('');
const email = ref('');
const username = ref('');
const password = ref('');
const busy = ref(false);
const errorMessage = ref('');

async function onCreateAdmin() {
  busy.value = true;
  errorMessage.value = '';

  const result = await post('/api/setup/admin', {
    username: username.value.trim(),
    password: password.value,
    email: email.value.trim(),
    displayName: displayName.value.trim()
  });

  busy.value = false;
  if (!result.ok) {
    errorMessage.value = result.message || 'Could not create the admin account';
    return;
  }

  emit('admin-created');
}
</script>

<template>
  <div class="setup">
    <h1>Set up your workspace</h1>
    <div class="setup-steps">
      <span :class="{ active: props.step === 'admin' }">1. Admin account</span>
      <span :class="{ active: props.step === 'domain' }">2. Domain</span>
    </div>

    <form v-if="props.step === 'admin'" @submit.prevent="onCreateAdmin">
      <fieldset :disabled="busy">
        <input type="submit" style="display: none;" />
        <FormGroup>
          <label for="setupName">Your name</label>
          <TextInput id="setupName" v-model="displayName" />
        </FormGroup>
        <FormGroup>
          <label for="setupEmail">Email</label>
          <EmailInput id="setupEmail" v-model="email" required />
        </FormGroup>
        <FormGroup>
          <label for="setupUsername">Username</label>
          <TextInput id="setupUsername" v-model="username" required />
        </FormGroup>
        <FormGroup>
          <label for="setupPassword">Password</label>
          <PasswordInput id="setupPassword" v-model="password" required />
          <small class="helper-text">At least 8 characters</small>
        </FormGroup>
        <p v-if="errorMessage" class="error-label">{{ errorMessage }}</p>
        <Button class="create-admin-button" :loading="busy" :disabled="busy || !email || !username || password.length < 8" @click="onCreateAdmin">Create admin account</Button>
      </fieldset>
    </form>

    <DomainSetup v-else />
  </div>
</template>

<style scoped>
.setup {
  max-width: 560px;
  margin: 0 auto;
  padding: 48px 16px;
}

.setup-steps {
  display: flex;
  gap: 24px;
  margin-bottom: 24px;
  color: var(--pankow-color-text-secondary);
}

.setup-steps .active {
  color: inherit;
  font-weight: var(--pankow-font-weight-bold);
}

.create-admin-button {
  margin-top: 10px;
}
</style>
