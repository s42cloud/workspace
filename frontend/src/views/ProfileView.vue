<script setup>
import { inject, ref, computed, watch } from 'vue';
import { TextInput, EmailInput, PasswordInput, FormGroup, ImagePicker, Button, Icon, Spinner, fetcher, useNotify } from '@cloudron/pankow';
import { isValidEmail } from '@cloudron/pankow/utils';

const user = inject('user');
const backgroundImage = inject('backgroundImage');
const refreshUser = inject('refreshUser');
const { notify } = useNotify();

const name = ref('');
const email = ref('');
const password = ref('');
const originalEmail = ref('');
const saving = ref(false);
const error = ref('');
const backgroundInput = ref(null);
const backgroundBusy = ref(false);

const AVATAR_FALLBACK = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="32" fill="#9ca3af"/><circle cx="32" cy="25" r="11" fill="#fff"/><path d="M32 40c-11 0-20 7-20 16h40c0-9-9-16-20-16z" fill="#fff"/></svg>'
);

const emailChanged = computed(() => email.value.trim().toLowerCase() !== originalEmail.value.toLowerCase());
const backgroundPreviewStyle = computed(() => backgroundImage.value ? { backgroundImage: `url("${backgroundImage.value}")` } : null);

watch(user, reset, { immediate: true });

function reset() {
  name.value = user.value?.name || user.value?.username || '';
  email.value = user.value?.email || '';
  originalEmail.value = user.value?.email || '';
  password.value = '';
  error.value = '';
}

async function readError(err) {
  let message = '';
  try {
    if (typeof err?.json === 'function') {
      const data = await err.json();
      message = data?.message || data?.error || '';
    }
  } catch (e) {
    // ignore
  }
  return message;
}

async function post(path, body) {
  try {
    const result = await fetcher.post(path, body);
    if (result.status < 200 || result.status >= 300) return { ok: false, message: result.body?.message || result.body?.error || '' };
    return { ok: true };
  } catch (err) {
    return { ok: false, message: await readError(err) };
  }
}

async function del(path) {
  try {
    const result = await fetcher.del(path, null);
    if (result.status < 200 || result.status >= 300) return { ok: false, message: result.body?.message || result.body?.error || '' };
    return { ok: true };
  } catch (err) {
    return { ok: false, message: await readError(err) };
  }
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

function pickBackground() {
  if (backgroundBusy.value || saving.value) return;
  backgroundInput.value?.click();
}

async function onBackgroundChange(event) {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file) return;

  if (file.size > 10 * 1024 * 1024) {
    notify({ type: 'danger', text: 'Background image is too large (max 10 MB).' });
    return;
  }

  backgroundBusy.value = true;
  const result = await post('/api/me/backgroundImage', { image: await fileToDataUrl(file) });
  backgroundBusy.value = false;

  if (!result.ok) {
    notify({ type: 'danger', text: result.message || 'Failed to set background image' });
    return;
  }

  await refreshUser();
  notify({ type: 'success', text: 'Background image updated' });
}

async function removeBackground() {
  if (backgroundBusy.value) return;

  backgroundBusy.value = true;
  const result = await del('/api/me/backgroundImage');
  backgroundBusy.value = false;

  if (!result.ok) {
    notify({ type: 'danger', text: result.message || 'Failed to remove background image' });
    return;
  }

  await refreshUser();
  notify({ type: 'success', text: 'Background image removed' });
}

async function onSubmit() {
  if (saving.value) return;

  error.value = '';
  const newName = name.value.trim();
  if (!newName) {
    error.value = 'Display name is required.';
    return;
  }

  const newEmail = email.value.trim();
  if (emailChanged.value) {
    if (!isValidEmail(newEmail)) {
      error.value = 'Enter a valid email address.';
      return;
    }
    if (!password.value) {
      error.value = 'Enter your current password to change email.';
      return;
    }
  }

  saving.value = true;
  try {
    if (newName !== (user.value?.name || '')) {
      const result = await post('/api/me/displayName', { displayName: newName });
      if (!result.ok) {
        error.value = result.message || 'Failed to update display name.';
        return;
      }
    }

    if (emailChanged.value) {
      const result = await post('/api/me/email', { email: newEmail, password: password.value });
      if (!result.ok) {
        error.value = result.message || 'Failed to update email.';
        return;
      }
    }

    await refreshUser();
    password.value = '';
    notify({ type: 'success', text: 'Profile updated' });
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="profile-page">
    <h1>Profile</h1>

    <div class="avatar-row">
      <ImagePicker
        mode="editable"
        :src="user?.picture || ''"
        :fallback-src="AVATAR_FALLBACK"
        :size="512"
        display-width="96px"
        :disabled="saving"
        :save-handler="onAvatarSave"
        :unset-handler="onAvatarUnset"
      />
    </div>

    <FormGroup>
      <label>Username</label>
      <div class="readonly">{{ user?.username }}</div>
    </FormGroup>

    <FormGroup>
      <label>Background image</label>
      <div class="background-picker">
        <div class="background-preview" :style="backgroundPreviewStyle" @click="pickBackground">
          <div v-if="!backgroundImage" class="background-placeholder">
            <Icon icon="fa-solid fa-image" class="background-placeholder-icon" />
            <span>Set background image</span>
          </div>
          <div v-else class="background-hint">
            <Spinner v-if="backgroundBusy" />
            <template v-else>
              <Icon icon="fa-solid fa-pencil" />
              <span>Change</span>
            </template>
          </div>
        </div>
        <input ref="backgroundInput" type="file" accept="image/*" class="background-input" @change="onBackgroundChange" />
        <Button v-if="backgroundImage" danger outline :loading="backgroundBusy" @click="removeBackground">Remove</Button>
      </div>
    </FormGroup>

    <div v-if="error" class="error-label">{{ error }}</div>

    <FormGroup>
      <label>Display name</label>
      <TextInput v-model="name" placeholder="Display name" />
    </FormGroup>

    <FormGroup>
      <label>Email</label>
      <EmailInput v-model="email" placeholder="Email" />
    </FormGroup>

    <FormGroup v-if="emailChanged">
      <label>Current password</label>
      <PasswordInput v-model="password" placeholder="Current password" />
    </FormGroup>

    <div class="actions">
      <Button :loading="saving" @click="onSubmit">Save</Button>
    </div>
  </div>
</template>

<style scoped>
.profile-page {
  max-width: 520px;
  margin: 0 auto;
  padding: 96px 24px 48px;
}

h1 {
  font-size: 22px;
  font-weight: 500;
  margin: 0 0 24px;
}

.avatar-row {
  display: flex;
  justify-content: center;
  margin-bottom: 20px;
}

.readonly {
  padding: 8px 0;
}

.background-picker {
  display: flex;
  align-items: center;
  gap: 12px;
}

.background-preview {
  position: relative;
  flex: 1;
  height: 120px;
  border-radius: 8px;
  background-color: var(--pankow-color-background);
  background-size: cover;
  background-position: center;
  background-repeat: no-repeat;
  cursor: pointer;
  overflow: hidden;
  border: 1px solid var(--pankow-input-border-color);
}

.background-preview:hover .background-hint {
  opacity: 1;
}

.background-placeholder {
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  color: var(--pankow-color-text-secondary);
  font-size: 13px;
}

.background-placeholder-icon {
  font-size: 22px;
}

.background-hint {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  color: white;
  font-size: 13px;
  background: rgba(0, 0, 0, 0.4);
  opacity: 0;
  transition: opacity 0.15s ease;
}

.background-input {
  display: none;
}

.error-label {
  color: var(--pankow-color-danger);
  font-size: 13px;
  margin: 4px 0;
}

label {
  font-size: 13px;
  color: var(--pankow-color-text-secondary);
  margin-bottom: 4px;
}

.actions {
  margin-top: 12px;
}
</style>
