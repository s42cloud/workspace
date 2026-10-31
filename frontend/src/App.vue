<script setup>
import { ref, onMounted, computed, provide } from 'vue';
import { useRouter } from 'vue-router';
import { Menu, LoginView, Icon, fetcher } from '@cloudron/pankow';

const router = useRouter();

const ready = ref(false);
const profileMenuRef = ref(null);
const avatarButton = ref(null);
const user = ref(null);
const apps = ref([]);
const backgroundImage = ref('');
const loginProviderName = ref('OpenID');
const dashboardUrl = ref('');
const loginLabel = computed(() => `Log in with ${loginProviderName.value || 'OpenID'}`);
const backgroundStyle = computed(() => backgroundImage.value ? { backgroundImage: `url("${backgroundImage.value}")` } : null);

fetcher.globalOptions.errorHook = (error) => {
  if (error instanceof TypeError) return console.error('Backend cannot be reached');

  if (error.status === 401) {
    user.value = null;
    apps.value = [];
    return;
  }

  if (error.status >= 500) {
    console.error(error);
    return;
  }

  throw error;
};

provide('user', user);
provide('apps', apps);
provide('backgroundImage', backgroundImage);
provide('refreshUser', fetchUser);

async function fetchConfig() {
  try {
    const result = await fetcher.get('/api/config');
    if (result.status !== 200) return;
    if (result.body?.oidcProviderName) loginProviderName.value = result.body.oidcProviderName;
    dashboardUrl.value = result.body?.dashboardUrl || '';
  } catch (error) {
    console.error('Failed to fetch config:', error);
  }
}

async function fetchUser() {
  try {
    const result = await fetcher.get('/api/me');
    if (result.status === 200) {
      user.value = result.body.user;
      backgroundImage.value = user.value.hasBackgroundImage ? `/api/me/backgroundImage?ts=${Date.now()}` : '';
    }
  } catch (error) {
    console.error('Failed to fetch user:', error);
  }
}

async function fetchApps() {
  try {
    const result = await fetcher.get('/api/apps');
    if (result.status === 200) apps.value = result.body.apps;
  } catch (error) {
    console.error('Failed to fetch apps:', error);
  }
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
  separator: true,
  visible: () => !!dashboardUrl.value
}, {
  label: 'Open Cloudron dashboard',
  visible: () => !!dashboardUrl.value,
  action: () => { window.location.href = dashboardUrl.value; }
}, {
  separator: true
}, {
  label: 'Log out',
  action: logout
}];

onMounted(async () => {
  await fetchConfig();
  await fetchUser();
  if (user.value) await fetchApps();
  ready.value = true;
});
</script>

<template>
  <div v-if="ready && !user" class="login-wrapper">
    <LoginView
      icon-url="/icon.svg"
      title="Hub"
      :login-label="loginLabel"
      message="Your apps, one place"
      footer="By Cloudron"
      @login="login"
    />
  </div>

  <div v-else-if="ready" class="app-shell" :class="{ 'has-background': backgroundImage }" :style="backgroundStyle">
    <div class="floating-profile">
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
  background-size: cover;
  background-position: center;
  background-repeat: no-repeat;
}

.app-shell.has-background .app-tile {
  background: color-mix(in srgb, var(--pankow-color-background-hover) 50%, transparent);
  backdrop-filter: blur(12px) saturate(150%);
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.14);
}

.app-shell.has-background .avatar-button {
  background: color-mix(in srgb, var(--pankow-body-background-color) 60%, transparent);
  backdrop-filter: blur(12px) saturate(150%);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.16);
}

.floating-profile {
  position: absolute;
  top: 16px;
  right: 16px;
  z-index: 10;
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
