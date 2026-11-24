<script setup>
import { computed, inject, onMounted, ref, useTemplateRef } from 'vue';
import { useRouter } from 'vue-router';
import { useNotify, Button, FormGroup, SettingsItem, ImagePicker, EditableField } from '@cloudron/pankow';
import { prettyLongDate } from '@cloudron/pankow/utils';
import AppPasswords from '../components/AppPasswords.vue';
import PrimaryEmailDialog from '../components/PrimaryEmailDialog.vue';
import FallbackEmailDialog from '../components/FallbackEmailDialog.vue';
import PasswordChangeDialog from '../components/PasswordChangeDialog.vue';
import DisableTwoFADialog from '../components/DisableTwoFADialog.vue';
import EnableTwoFADialog from '../components/EnableTwoFADialog.vue';
import Section from '../components/Section.vue';
import { startRegistration } from '@simplewebauthn/browser';
import { get, post, del } from '../api.js';

const user = inject('user');
const refreshUser = inject('refreshUser');
const { notify } = useNotify();
const router = useRouter();

const savingDisplayName = ref(false);
const passkeyBusy = ref(false);
// passkeys are bound to hub.<domain>, so they need https
const canUsePasskeys = window.location.protocol === 'https:';
const sessions = ref([]);
const sessionsLoading = ref(true);
const sessionsError = ref('');

const primaryEmailDialog = useTemplateRef('primaryEmailDialog');
const fallbackEmailDialog = useTemplateRef('fallbackEmailDialog');
const passwordChangeDialog = useTemplateRef('passwordChangeDialog');
const disableTwoFADialog = useTemplateRef('disableTwoFADialog');
const enableTwoFADialog = useTemplateRef('enableTwoFADialog');

const AVATAR_FALLBACK = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="32" fill="#9ca3af"/><circle cx="32" cy="25" r="11" fill="#fff"/><path d="M32 40c-11 0-20 7-20 16h40c0-9-9-16-20-16z" fill="#fff"/></svg>'
);

const isLdapUser = computed(() => !!user.value?.isLdapUser);
const canEditEmail = computed(() => !!user.value?.username && !isLdapUser.value);
const canEditDisplayName = computed(() => !!user.value?.username && !isLdapUser.value);
const showTotp = computed(() => !isLdapUser.value);
const showPasskey = computed(() => !isLdapUser.value);

function goBack() {
  router.push('/');
}

async function onDisplayNameSave(newName) {
  savingDisplayName.value = true;

  const result = await post('/api/me/displayName', { displayName: newName });
  savingDisplayName.value = false;

  if (!result.ok) {
    notify({ type: 'danger', text: result.message || 'Failed to set display name' });
    return;
  }

  await refreshUser();
}

function onChangeEmail(currentEmail) {
  primaryEmailDialog.value.open(currentEmail);
}

function onChangeFallbackEmail(currentFallbackEmail) {
  fallbackEmailDialog.value.open(currentFallbackEmail);
}

function fileToDataUrl(file) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.readAsDataURL(file);
  });
}

async function onAvatarSave(file) {
  const dataUrl = await fileToDataUrl(file);
  const result = await post('/api/me/avatar', { image: dataUrl });

  if (!result.ok) {
    notify({ type: 'danger', text: result.message || 'Failed to update avatar' });
    return new Error(result.message || 'Failed to update avatar');
  }

  await refreshUser();
  notify({ type: 'success', text: 'Avatar updated' });
  return null;
}

async function onAvatarUnset() {
  const result = await del('/api/me/avatar');

  if (!result.ok) {
    notify({ type: 'danger', text: result.message || 'Failed to remove avatar' });
    return new Error(result.message || 'Failed to remove avatar');
  }

  await refreshUser();
  notify({ type: 'success', text: 'Avatar removed' });
  return null;
}

function onPasswordChange() {
  passwordChangeDialog.value.open();
}

function onOpenTwoFASetup() {
  enableTwoFADialog.value.open();
}

function onTwoFADisable(method) {
  disableTwoFADialog.value.open(method);
}

async function onEnableTwoFASuccess() {
  await refreshUser();
}

async function onTwoFADisableSuccess() {
  await refreshUser();
}

async function onPasskeySetup() {
  passkeyBusy.value = true;
  try {
    const options = await post('/api/me/passkey/registration_options', {});
    if (!options.ok) throw new Error(options.message || 'Could not start passkey setup');

    const response = await startRegistration({ optionsJSON: options.body });
    const result = await post('/api/me/passkey/register', { response, name: 'Passkey' });
    if (!result.ok) throw new Error(result.message || 'Could not register passkey');

    notify({ type: 'success', text: 'Passkey added' });
    await refreshUser();
  } catch (error) {
    if (error.name !== 'NotAllowedError') notify({ type: 'danger', text: error.message || 'Could not register passkey' });
  }
  passkeyBusy.value = false;
}


async function loadSessions() {
  const result = await get('/api/me/sessions');
  sessionsLoading.value = false;
  sessionsError.value = '';

  if (!result.ok) {
    sessionsError.value = result.message || 'Could not load login sessions';
    notify({ type: 'danger', text: sessionsError.value });
    return;
  }

  sessions.value = result.body.sessions || [];
}

async function onRemoveSession(session) {
  if (session.current) {
    const result = await del('/api/me/sessions/current');
    if (!result.ok) {
      notify({ type: 'danger', text: result.message || 'Could not end the Cloudron session' });
      return;
    }

    window.location.href = '/auth/logout';
    return;
  }

  const result = await del(`/api/me/sessions/${encodeURIComponent(session.id)}`);
  if (!result.ok) {
    notify({ type: 'danger', text: result.message || 'Could not remove session' });
    return;
  }

  await loadSessions();
}

async function onLogoutAll() {
  const result = await del('/api/me/sessions');
  if (!result.ok) {
    notify({ type: 'danger', text: result.message || 'Could not log out all sessions' });
    return;
  }

  window.location.href = '/auth/logout';
}

onMounted(async function () {
  await refreshUser();
  await loadSessions();
});
</script>

<template>
  <div class="profile-view">
    <PrimaryEmailDialog ref="primaryEmailDialog" @success="refreshUser"/>
    <FallbackEmailDialog ref="fallbackEmailDialog" @success="refreshUser"/>
    <PasswordChangeDialog ref="passwordChangeDialog" @success="refreshUser"/>
    <DisableTwoFADialog ref="disableTwoFADialog" @success="onTwoFADisableSuccess"/>
    <EnableTwoFADialog
      ref="enableTwoFADialog"
      @success="onEnableTwoFASuccess"
    />

    <Section>
      <template #header-title>
        <span class="profile-title">
          <Button tool plain icon="fa-solid fa-arrow-left" @click="goBack"/>
          <span>Profile</span>
        </span>
      </template>
      <div class="profile-head">
        <div class="avatar-col">
          <ImagePicker
            mode="editable"
            :src="user?.picture || ''"
            :fallback-src="AVATAR_FALLBACK"
            :size="512"
            display-width="128px"
            :save-handler="onAvatarSave"
            :unset-handler="onAvatarUnset"
          />
        </div>
        <div class="fields-col">
          <SettingsItem>
            <FormGroup>
              <label>Username</label>
              <div>{{ user?.username }}</div>
            </FormGroup>
            <div class="settings-actions">
              <Button v-if="!isLdapUser" plain @click="onPasswordChange()">Change password</Button>
            </div>
          </SettingsItem>

          <SettingsItem>
            <EditableField
              label="Display name"
              :saving="savingDisplayName"
              :value="user?.displayName || ''"
              :disabled="!canEditDisplayName"
              :required="true"
              @save="onDisplayNameSave"
            />
          </SettingsItem>

          <SettingsItem>
            <FormGroup>
              <label>Primary email</label>
              <div>{{ user?.email }}</div>
            </FormGroup>
            <div class="settings-actions">
              <Button v-if="canEditEmail" plain @click="onChangeEmail(user?.email || '')">Edit</Button>
            </div>
          </SettingsItem>

          <SettingsItem>
            <FormGroup>
              <label>Password recovery email</label>
              <div>{{ user?.fallbackEmail || 'No email address set' }}</div>
            </FormGroup>
            <div class="settings-actions">
              <Button v-if="canEditEmail" plain @click="onChangeFallbackEmail(user?.fallbackEmail || '')">Edit</Button>
            </div>
          </SettingsItem>

          <SettingsItem v-if="showTotp">
            <FormGroup>
              <label>TOTP</label>
              <div v-if="user?.totpEnabled">Enabled</div>
              <div v-else-if="user?.id">Not set</div>
            </FormGroup>
            <div v-if="user?.id" class="settings-actions">
              <Button tool plain v-if="user?.totpEnabled" @click="onTwoFADisable('totp')">Disable</Button>
              <Button tool plain v-else @click="onOpenTwoFASetup()">Set up</Button>
            </div>
          </SettingsItem>

          <SettingsItem v-if="showPasskey">
            <FormGroup>
              <label>Passkey</label>
              <div v-if="user?.hasPasskey">Enabled</div>
              <div v-else-if="user?.id">Not set</div>
            </FormGroup>
            <div v-if="user?.id" class="settings-actions">
              <Button tool plain v-if="user?.hasPasskey" @click="onTwoFADisable('passkey')">Disable</Button>
              <Button tool plain v-else-if="canUsePasskeys" :loading="passkeyBusy" :disabled="passkeyBusy" @click="onPasskeySetup()">Set up</Button>
              <span v-else class="text-muted">Available once the workspace has a domain</span>
            </div>
          </SettingsItem>
        </div>
      </div>
    </Section>

    <AppPasswords/>

    <Section title="App sessions">
      <SettingsItem>
        <FormGroup>
          <div>Apps you are signed in to. Removing one signs you out of that app.</div>
        </FormGroup>
        <div class="settings-actions">
          <Button plain @click="onLogoutAll">Log out everywhere</Button>
        </div>
      </SettingsItem>
      <div v-if="sessionsError" class="session-placeholder">{{ sessionsError }}</div>
      <div v-else-if="sessionsLoading" class="session-placeholder">Loading sessions…</div>
      <div v-else-if="sessions.length === 0" class="session-placeholder">No active sessions</div>
      <div v-else class="session-list">
        <div v-for="session in sessions" :key="session.id" class="session-item">
          <div class="session-main">
            <div class="session-details">
              <div class="session-title">{{ session.name }}</div>
              <div>Since {{ prettyLongDate(session.creationTime) }}</div>
            </div>
          </div>
          <div class="session-action">
            <Button plain @click="onRemoveSession(session)">Remove</Button>
          </div>
        </div>
      </div>
    </Section>
  </div>
</template>

<style scoped>
.profile-view {
  max-width: 720px;
  width: 100%;
  margin: 0 auto;
  padding: 96px 24px 48px;
  box-sizing: border-box;
}

.profile-title {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 22px;
  font-weight: var(--pankow-font-weight-bold);
}

.profile-head {
  display: flex;
  flex-wrap: wrap;
  gap: 20px;
}

.avatar-col {
  width: 128px;
}

.fields-col {
  flex-grow: 1;
  min-width: 280px;
}

.settings-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.session-placeholder {
  text-align: center;
  color: var(--pankow-color-text-secondary);
  padding: 12px 0;
}

.session-list {
  display: flex;
  flex-direction: column;
}

.session-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 10px 0;
  border-top: 1px solid var(--pankow-color-border);
}

.session-main {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.session-icon {
  width: 24px;
  text-align: center;
  flex-shrink: 0;
}

.session-details {
  min-width: 0;
  font-size: 13px;
  line-height: 1.5;
}

.session-title {
  font-weight: var(--pankow-font-weight-bold);
}

.session-action {
  flex-shrink: 0;
}
</style>
