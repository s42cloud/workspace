<script setup>
import { inject, onMounted, ref, useTemplateRef, watch } from 'vue';
import { useNotify, Button, ClipboardButton, DateTimeInput, Dialog, SingleSelect, FormGroup, TextInput, InputDialog, InputGroup, ListItem, ProgressBar } from '@cloudron/pankow';
import { prettyLongDate } from '@cloudron/pankow/utils';
import Section from './Section.vue';
import { get, post, del } from '../api.js';

const { notify } = useNotify();

const apps = inject('apps');
const refreshApps = inject('refreshApps');

const newDialog = useTemplateRef('newDialog');
const inputDialog = useTemplateRef('inputDialog');
const passwords = ref([]);
const listError = ref('');
const unavailable = ref(false);

function createActionMenu(appPassword) {
  return [{
    icon: 'fa-solid fa-trash-alt',
    label: 'Remove',
    quickAction: true,
    action: onRemove.bind(null, appPassword),
  }];
}

// new dialog props
const addedPassword = ref('');
const passwordName = ref('');
const identifiers = ref([]);
const identifier = ref('');
const expirationTimeDate = ref('');
const minExpiresAt = new Date().toISOString().slice(0, 16);
const addError = ref('');
const loading = ref(true);
const busy = ref(false);

const appsById = {};

function identifierLabel(id) {
  const app = appsById[id];
  if (!app) return id;
  return `${app.label} (${app.fqdn})`;
}

async function refresh() {
  listError.value = '';

  const result = await get('/api/me/appPasswords');
  if (!result.ok) {
    listError.value = result.message || 'Could not list app tokens';
    notify({ type: 'danger', text: listError.value });
    return;
  }

  unavailable.value = false;

  for (const password of result.body.appTokens || []) {
    password.label = password.identifiers.map(identifierLabel).join(', ');
    password.expired = password.expirationTime && new Date(password.expirationTime) < new Date();
  }

  passwords.value = result.body.appTokens || [];
}

const form = useTemplateRef('form');
const isFormValid = ref(false);

function checkValidity() {
  isFormValid.value = form.value ? form.value.checkValidity() : false;
}

function onReset() {
  setTimeout(() => {
    passwordName.value = '';
    identifier.value = '';
    expirationTimeDate.value = '';
    addedPassword.value = '';
    addError.value = '';
  }, 500); // wait for dialog animation
}

async function onSubmit() {
  if (!form.value.reportValidity()) return;

  addError.value = '';
  busy.value = true;

  const expirationTime = expirationTimeDate.value ? new Date(expirationTimeDate.value).toISOString() : null;
  const result = await post('/api/me/appPasswords', {
    identifiers: [ identifier.value ],
    name: passwordName.value,
    expirationTime
  });
  busy.value = false;

  if (!result.ok) {
    addError.value = result.message || 'Failed to create token';
    return;
  }

  passwordName.value = '';
  identifier.value = '';
  expirationTimeDate.value = '';
  addedPassword.value = result.body.token;

  await refresh();
}

async function onRemove(appPassword) {
  const yes = await inputDialog.value.confirm({
    title: 'Remove app token',
    message: `Remove app token "${appPassword.name}" ?`,
    confirmStyle: 'danger',
    confirmLabel: 'Remove',
    rejectLabel: 'Cancel',
    rejectStyle: 'secondary'
  });

  if (!yes) return;

  const result = await del(`/api/me/appPasswords/${encodeURIComponent(appPassword.id)}`);
  if (!result.ok) {
    notify({ type: 'danger', text: result.message || 'Could not remove app token' });
    return;
  }

  await refresh();
}

function lastUsedLabel(password) {
  if (!password.lastUsedTime) return 'Never';
  return prettyLongDate(password.lastUsedTime);
}

function rebuildIdentifiers() {
  identifiers.value = [];

  for (const id of Object.keys(appsById)) delete appsById[id];

  // app passwords work for CalDAV, CardDAV and WebDAV of the app they are for
  (apps.value || []).forEach(function (app) {
    identifiers.value.push({ id: app.id, label: `${app.label} (${app.fqdn})` });
    appsById[app.id] = app;
  });
}

watch(() => apps.value, rebuildIdentifiers, { immediate: true });

onMounted(async () => {
  // The profile page can be opened directly after login; retry the app list if
  // the initial fetch failed so the app selector is complete.
  if ((apps.value || []).length === 0 && refreshApps) await refreshApps();

  await refresh();
  loading.value = false;
});
</script>

<template>
  <div>
    <InputDialog ref="inputDialog" />

    <Dialog ref="newDialog"
      title="Add app token"
      :confirm-busy="busy"
      :confirm-active="addedPassword || (!busy && isFormValid)"
      :confirm-label="addedPassword ? '' : 'Add'"
      confirm-style="primary"
      :reject-label="addedPassword ? 'Close' : 'Cancel'"
      reject-style="secondary"
      @confirm="onSubmit()"
      @close="onReset()"
    >
      <div>
        <div class="error-label" v-show="addError">{{ addError }}</div>
        <Transition name="slide-left" mode="out-in">
          <div v-if="!addedPassword">
            <form @submit.prevent="onSubmit()" autocomplete="off" ref="form" @input="checkValidity()">
              <fieldset :disabled="busy">
                <input style="display: none" type="submit"/>
                <FormGroup>
                  <label for="passwordName">Token name</label>
                  <TextInput id="passwordName" v-model="passwordName" required/>
                </FormGroup>

                <FormGroup>
                  <label>App</label>
                  <SingleSelect outline v-model="identifier" :options="identifiers" option-label="label" option-key="id" required/>
                </FormGroup>

                <FormGroup>
                  <label for="expirationTime">Expiry date (optional)</label>
                  <DateTimeInput id="expirationTime" v-model="expirationTimeDate" :min="minExpiresAt"/>
                </FormGroup>
              </fieldset>
            </form>
          </div>
          <div v-else>
            <p>Use the following token to authenticate:</p>
            <InputGroup>
              <TextInput v-model="addedPassword" readonly style="flex-grow: 1;"/>
              <ClipboardButton :value="addedPassword" />
            </InputGroup>
            <p>Please copy the token now. It won't be shown again for security purposes.</p>
          </div>
        </Transition>
      </div>
    </Dialog>

    <Section title="App tokens">
      <template #header-buttons>
        <Button v-if="!unavailable" @click="newDialog.open()">Add</Button>
      </template>

      <div v-if="unavailable" class="app-passwords-placeholder">App tokens are not available.</div>

      <template v-else>
        <div>App tokens sign in clients that cannot use the browser login, like calendar, contacts and file sync apps (CalDAV, CardDAV, WebDAV), or act as a Bearer token for the app's API.</div>
        <br/>

        <ProgressBar v-if="loading" mode="indeterminate" :show-label="false" :slim="true" :show-track="false"/>
        <div v-else-if="listError" class="app-passwords-placeholder">{{ listError }}</div>
        <div v-else-if="passwords.length === 0" class="app-passwords-placeholder">No app tokens</div>
        <div v-else class="app-passwords-list">
          <ListItem
            v-for="password in passwords"
            :key="password.id"
            :class="{ 'text-muted': password.expired }"
            :actions="createActionMenu(password)"
          >
            <template #label>{{ password.name }}</template>
            <template #subtext>
              <div>{{ password.label }}</div>
              <div v-if="password.expirationTime">
                {{ password.expired ? 'Expired' : 'Expires' }}: {{ prettyLongDate(password.expirationTime) }}
              </div>
              <div>Last used: {{ lastUsedLabel(password) }}</div>
            </template>
          </ListItem>
        </div>
      </template>
    </Section>
  </div>
</template>

<style scoped>
.app-passwords-placeholder {
  text-align: center;
  margin-top: 60px;
}

.app-passwords-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
</style>
