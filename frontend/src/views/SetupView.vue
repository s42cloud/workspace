<script setup>
import { onMounted, onUnmounted, ref } from 'vue';
import { Button, Checkbox, EmailInput, FormGroup, PasswordInput, TextInput } from '@cloudron/pankow';
import { get, post } from '../api.js';

const props = defineProps({
  status: { type: Object, required: true }
});

const emit = defineEmits([ 'done' ]);

const displayName = ref('');
const email = ref('');
const username = ref('');
const password = ref('');
const apps = ref((props.status.apps || []).map(function (app) {
  return { ...app, selected: true };
}));
const busy = ref(false);
const installing = ref(!!props.status.workspace?.active);
const message = ref(props.status.workspace?.message || '');
const errorMessage = ref(props.status.workspace?.errorMessage || '');
const autoLoginToken = ref('');
let timer = null;

function stopPolling() {
  if (timer) clearTimeout(timer);
  timer = null;
}

async function poll() {
  const result = await get('/api/setup');
  if (!result.ok) {
    errorMessage.value = result.message || 'Could not read setup status';
    busy.value = false;
    installing.value = false;
    return;
  }

  if (result.body.workspace?.errorMessage) {
    errorMessage.value = result.body.workspace.errorMessage;
    busy.value = false;
    installing.value = false;
    stopPolling();
    return;
  }

  if (result.body.activated && !result.body.workspace?.active) {
    stopPolling();
    emit('done', autoLoginToken.value);
    return;
  }

  message.value = result.body.workspace?.message || 'Installing apps';
  timer = setTimeout(poll, 2000);
}

async function onSubmit() {
  busy.value = true;
  errorMessage.value = '';

  const selected = apps.value.filter(function (app) { return app.selected; }).map(function (app) {
    return { appStoreId: app.appStoreId, subdomain: app.subdomain.trim().toLowerCase() };
  });

  const result = await post('/api/setup', {
    username: username.value.trim(),
    password: password.value,
    email: email.value.trim(),
    displayName: displayName.value.trim(),
    apps: selected
  });

  if (!result.ok) {
    errorMessage.value = result.message || 'Could not set up the workspace';
    busy.value = false;
    return;
  }

  autoLoginToken.value = result.body?.token || '';
  installing.value = true;
  message.value = 'Installing apps';
  poll();
}

onMounted(function () {
  if (installing.value) {
    busy.value = true;
    poll();
  }
});

onUnmounted(stopPolling);
</script>

<template>
  <div class="setup">
    <h1>Set up your workspace</h1>

    <p v-if="installing" class="setup-message">{{ message || 'Installing apps' }}</p>
    <p v-else-if="errorMessage" class="setup-error">{{ errorMessage }}</p>

    <form v-if="!installing" @submit.prevent="onSubmit">
      <FormGroup>
        <TextInput v-model="displayName" placeholder="Your name" />
      </FormGroup>
      <FormGroup>
        <EmailInput v-model="email" placeholder="Email" required />
      </FormGroup>
      <FormGroup>
        <TextInput v-model="username" placeholder="Username" required />
      </FormGroup>
      <FormGroup>
        <PasswordInput v-model="password" placeholder="Password" required />
      </FormGroup>

      <h2>Apps on {{ status.domain }}</h2>
      <div v-for="app in apps" :key="app.appStoreId" class="setup-app">
        <Checkbox v-model="app.selected" :label="app.title" />
        <TextInput v-model="app.subdomain" :disabled="!app.selected" />
      </div>

      <Button :loading="busy" :disabled="busy" @click="onSubmit">Create account</Button>
    </form>
  </div>
</template>

<style scoped>
.setup {
  max-width: 480px;
  margin: 0 auto;
  padding: 48px 16px;
}

.setup-app {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 8px;
}

.setup-error {
  color: var(--pankow-color-danger);
}

.setup-message {
  color: var(--pankow-color-text-secondary);
}
</style>
