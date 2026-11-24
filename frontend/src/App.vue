<script setup>
import { ref, onMounted, computed, provide } from 'vue';
import { useRouter } from 'vue-router';
import { Menu, LoginView, Icon, fetcher } from '@cloudron/pankow';
import SetupView from './views/SetupView.vue';
import PasswordLogin from './components/PasswordLogin.vue';

const router = useRouter();

const ready = ref(false);
const profileMenuRef = ref(null);
const avatarButton = ref(null);
const user = ref(null);
const config = ref({ name: 's42', domain: '', hubOrigin: '', setupStep: 'admin' });
const apps = ref([]);
const appsError = ref('');
const displayName = computed(() => user.value?.displayName || user.value?.username || '');
const profile = computed(() => ({
  ...user.value,
  isAtLeastOwner: user.value?.role === 'owner',
  isAtLeastAdmin: user.value?.role === 'owner' || user.value?.role === 'admin'
}));
// the setup wizard until the domain is set. creating the admin signs them in, the domain step needs that session
const inSetup = computed(() => config.value.setupStep !== 'done');
let refreshingApps = false;

fetcher.globalOptions.errorHook = (error) => {
  if (error instanceof TypeError) return console.error('Backend cannot be reached');

  if (error.status === 401) {
    let path = '';
    try { path = new URL(error.url, window.location.origin).pathname; } catch (e) { /* ignore */ }

    if (path === '/api/me' || path === '/api/apps') {
      user.value = null;
      apps.value = [];
    }
    return;
  }

  if (error.status >= 500) console.error(error);
};

provide('user', user);
provide('profile', profile);
provide('apps', apps);
provide('appsError', appsError);
provide('refreshApps', fetchApps);
provide('refreshUser', fetchUser);
provide('config', config);

async function fetchConfig() {
  try {
    const result = await fetcher.get('/api/config');
    if (result.status === 200) config.value = result.body;
  } catch (error) {
    console.error('Failed to fetch config:', error);
  }
}

async function fetchUser() {
  try {
    const result = await fetcher.get('/api/me');
    if (result.status === 200) user.value = result.body.user;
  } catch (error) {
    user.value = null;
  }
}

async function fetchApps() {
  if (refreshingApps) return;
  refreshingApps = true;

  try {
    const result = await fetcher.get('/api/apps');
    if (result.status !== 200) {
      if (apps.value.length === 0) appsError.value = 'Could not load apps';
      return;
    }

    apps.value = result.body.apps;
    appsError.value = '';
  } catch (error) {
    console.error('Failed to fetch apps:', error);
    if (apps.value.length === 0) appsError.value = 'Could not load apps';
  } finally {
    refreshingApps = false;
  }
}

async function onAdminCreated() {
  await fetchConfig();
  await fetchUser();
}

async function onPasswordLogin() {
  await fetchUser();
  if (user.value && !inSetup.value) await fetchApps();
}

function login() {
  window.location.href = '/auth/login';
}

function logout() {
  window.location.href = '/auth/logout';
}

function openProfileMenu(event) {
  profileMenuRef.value.open(event, avatarButton.value);
}

const profileMenu = [{
  label: 'Apps',
  action: () => router.push('/')
}, {
  label: 'Profile',
  action: () => router.push('/profile')
}, {
  label: 'Settings',
  visible: () => profile.value.isAtLeastAdmin,
  action: () => router.push('/settings')
}, {
  separator: true
}, {
  label: 'Log out',
  action: logout
}];

onMounted(async () => {
  await fetchConfig();

  // with a domain the hub only lives on hub.<domain>
  if (config.value.hubOrigin && window.location.origin !== config.value.hubOrigin) {
    window.location.replace(config.value.hubOrigin + window.location.pathname + window.location.hash);
    return;
  }

  await fetchUser();
  if (user.value && !inSetup.value) await fetchApps();
  ready.value = true;
});
</script>

<template>
  <div v-if="ready && inSetup && (config.setupStep === 'admin' || profile.isAtLeastAdmin)" class="login-wrapper">
    <SetupView :step="config.setupStep" @admin-created="onAdminCreated" />
  </div>

  <div v-else-if="ready && !user && !config.domain" class="login-wrapper">
    <PasswordLogin :name="config.name" @success="onPasswordLogin" />
  </div>

  <div v-else-if="ready && !user" class="login-wrapper">
    <LoginView
      icon-url="/icon.svg"
      :title="config.name"
      login-label="Log in"
      message="Your apps, one place"
      footer=""
      @login="login"
    />
  </div>

  <div v-else-if="ready" class="app-shell">
    <div class="floating-profile">
      <span v-if="displayName" class="profile-name">{{ displayName }}</span>
      <button ref="avatarButton" class="avatar-button" type="button" aria-label="Profile menu" @click="openProfileMenu">
        <img v-if="user.picture" class="avatar-image" :src="user.picture" alt="" />
        <Icon v-else icon="fa-solid fa-circle-user" class="avatar-fallback" />
      </button>
      <Menu ref="profileMenuRef" :model="profileMenu" />
    </div>
    <div class="app-body" tabindex="-1">
      <router-view v-slot="{ Component }">
        <transition name="fade" mode="out-in">
          <component :is="Component" />
        </transition>
      </router-view>
    </div>
  </div>
</template>

<style>
.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.1s ease;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}

body {
  background-color: var(--pankow-body-background-color);
}

#app {
  height: 100%;
  overflow: hidden;
}

.app-shell {
  position: relative;
  height: 100%;
  width: 100%;
}

.floating-profile {
  position: absolute;
  top: 16px;
  right: 16px;
  z-index: 10;
  display: flex;
  align-items: center;
  gap: 8px;
}

.avatar-button {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  padding: 0;
  border: 1px solid var(--pankow-input-border-color);
  border-radius: 50%;
  background: transparent;
  cursor: pointer;
  overflow: hidden;
}

.avatar-button:hover {
  background: var(--pankow-color-background-hover);
}

.profile-name {
  max-width: 240px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 14px;
  font-weight: var(--pankow-font-weight-bold);
}

.avatar-image {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.avatar-fallback {
  font-size: 24px;
  color: var(--pankow-color-text-secondary);
}

.app-body {
  height: 100%;
  overflow-y: auto;
}

.login-wrapper {
  height: 100%;
  min-height: 100vh;
}
</style>
