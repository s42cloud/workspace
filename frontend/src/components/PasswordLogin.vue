<script setup>
import { ref } from 'vue';
import { Button, FormGroup, PasswordInput, TextInput } from '@cloudron/pankow';
import { post } from '../api.js';

// Login while the workspace has no domain yet. After that the OpenID provider on hub.<domain> does the login.

defineProps({
  name: { type: String, default: 's42' }
});

const emit = defineEmits([ 'success' ]);

const username = ref('');
const password = ref('');
const totpToken = ref('');
const totpRequired = ref(false);
const busy = ref(false);
const errorMessage = ref('');

async function onSubmit() {
  busy.value = true;
  errorMessage.value = '';

  const result = await post('/api/auth/login', { username: username.value.trim(), password: password.value, totpToken: totpToken.value || undefined });
  busy.value = false;

  if (!result.ok) {
    errorMessage.value = result.status === 401 ? 'Incorrect username or password' : (result.message || 'Could not log in');
    return;
  }
  if (result.body.twoFactorRequired) {
    totpRequired.value = true;
    if (!result.body.totpRequired) errorMessage.value = 'Passkeys need the domain. Ask an admin to finish the setup.';
    return;
  }

  emit('success');
}
</script>

<template>
  <div class="password-login">
    <h1>{{ name }}</h1>
    <form @submit.prevent="onSubmit">
      <fieldset :disabled="busy">
        <input type="submit" style="display: none;" />
        <template v-if="!totpRequired">
          <FormGroup>
            <label for="loginUsername">Username or email</label>
            <TextInput id="loginUsername" v-model="username" required autofocus />
          </FormGroup>
          <FormGroup>
            <label for="loginPassword">Password</label>
            <PasswordInput id="loginPassword" v-model="password" required />
          </FormGroup>
        </template>
        <FormGroup v-else>
          <label for="loginTotp">TOTP token</label>
          <TextInput id="loginTotp" v-model="totpToken" required autofocus />
          <small class="helper-text">You can also enter a backup code</small>
        </FormGroup>
        <p v-if="errorMessage" class="error-label">{{ errorMessage }}</p>
        <Button :loading="busy" :disabled="busy" @click="onSubmit">Log in</Button>
      </fieldset>
    </form>
  </div>
</template>

<style scoped>
.password-login {
  max-width: 400px;
  margin: 0 auto;
  padding: 96px 16px;
}
</style>
