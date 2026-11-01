<script setup>
import { computed, inject, onMounted, onUnmounted, ref, watch } from 'vue';
import { Icon, Spinner } from '@cloudron/pankow';
import AppGrid from '../components/AppGrid.vue';
import SearchBar from '../components/SearchBar.vue';
import { isAppStopped, isAppTaskActive } from '../apps.js';

const apps = inject('apps');
const appsError = inject('appsError');
const refreshApps = inject('refreshApps');
const user = inject('user');

const search = ref('');
const searchBar = ref(null);
const selectedIndex = ref(-1);
const editMode = ref(false);
const placement = ref({});

const PLACEMENT_KEY = 'hub:apps:grid';
const REFRESH_INTERVAL = 2000;

const FALLBACK_ICON = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="12" fill="#9ca3af" opacity="0.35"/></svg>'
);

const isSearching = computed(() => !!search.value.trim());

const filteredApps = computed(() => {
  const query = search.value.trim().toLowerCase();
  if (!query) return apps.value;

  return apps.value.filter((app) => {
    const haystack = `${app.name || ''} ${app.description || ''} ${app.label || ''} ${app.fqdn || ''}`.toLowerCase();
    return haystack.includes(query);
  });
});

const welcomeName = computed(() => user.value?.displayName || user.value?.username || '');

function placementKey() {
  const userId = user.value?.id || 'default';
  return `${PLACEMENT_KEY}:${userId}`;
}

function loadPlacement() {
  try {
    const raw = localStorage.getItem(placementKey());
    if (!raw) return {};

    const parsed = JSON.parse(raw);
    return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
  } catch (e) {
    return {};
  }
}

function savePlacement(value) {
  try {
    localStorage.setItem(placementKey(), JSON.stringify(value));
  } catch (e) {
    // storage may be unavailable
  }
}

function onPlacementChange(value) {
  placement.value = value;
  savePlacement(value);
}

let refreshTimer = null;
let active = false;

async function poll() {
  const started = Date.now();
  if (active && !editMode.value) await refreshApps();
  if (!active) return;

  refreshTimer = setTimeout(poll, Math.max(0, REFRESH_INTERVAL - (Date.now() - started)));
}

function startPolling() {
  stopPolling();
  poll();
}

function stopPolling() {
  clearTimeout(refreshTimer);
  refreshTimer = null;
}

// browsers throttle timers in hidden tabs, so refresh as soon as we are back
function onWindowFocus() {
  if (active && !editMode.value) refreshApps();
}

function onVisibilityChange() {
  if (document.visibilityState === 'visible') onWindowFocus();
}

function openApp(app) {
  if (!app?.location || isAppStopped(app) || isAppTaskActive(app)) return;
  window.open(app.location, '_blank', 'noopener,noreferrer');
}

function onSearchKeydown(event) {
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    const count = filteredApps.value.length;
    if (count === 0) return;

    event.preventDefault();
    const current = selectedIndex.value;
    if (event.key === 'ArrowDown') selectedIndex.value = current < 0 ? 0 : Math.min(current + 1, count - 1);
    else selectedIndex.value = current < 0 ? count - 1 : Math.max(current - 1, 0);
    return;
  }

  if (event.key !== 'Enter') return;

  const app = filteredApps.value[selectedIndex.value] || filteredApps.value[0];
  if (!app) return;

  event.preventDefault();
  openApp(app);
}

function onGlobalKeydown(event) {
  if (event.key === 'Escape') {
    if (search.value) {
      search.value = '';
      selectedIndex.value = -1;
      searchBar.value?.focus();
      return;
    }

    if (editMode.value) editMode.value = false;
    return;
  }

  if (event.key !== '/' || editMode.value) return;

  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || document.activeElement?.isContentEditable) return;

  event.preventDefault();
  searchBar.value?.focus();
}

watch(search, () => {
  selectedIndex.value = -1;
  if (search.value.trim()) editMode.value = false;
});

onMounted(async function () {
  active = true;
  placement.value = loadPlacement();

  window.addEventListener('keydown', onGlobalKeydown);
  window.addEventListener('focus', onWindowFocus);
  document.addEventListener('visibilitychange', onVisibilityChange);

  await refreshApps();
  if (active) startPolling();
});

onUnmounted(function () {
  active = false;
  stopPolling();

  window.removeEventListener('keydown', onGlobalKeydown);
  window.removeEventListener('focus', onWindowFocus);
  document.removeEventListener('visibilitychange', onVisibilityChange);
});
</script>

<template>
  <div class="home">
    <div class="welcome">
      <h1 class="welcome-title">Welcome {{ welcomeName }}</h1>
      <p class="welcome-subtext">Let's jump right in</p>
    </div>

    <div class="search-wrap">
      <SearchBar v-show="!editMode" ref="searchBar" v-model="search" placeholder="Search apps" @keydown="onSearchKeydown" />
    </div>

    <button v-if="editMode" class="done-button" type="button" @click="editMode = false">Done</button>

    <p v-if="appsError && apps.length === 0" class="empty">{{ appsError }}</p>

    <template v-else>
      <p v-if="isSearching && filteredApps.length === 0" class="empty">No results</p>

      <div v-else-if="isSearching" class="search-results">
        <div class="result-section">
          <div class="result-title">Apps</div>
          <a
            v-for="(app, index) in filteredApps"
            :key="app.id"
            class="result-item"
            :class="{ 'is-selected': index === selectedIndex, disabled: isAppStopped(app) || isAppTaskActive(app) }"
            :href="!isAppStopped(app) && !isAppTaskActive(app) && app.location ? app.location : undefined"
            :target="!isAppStopped(app) && !isAppTaskActive(app) && app.location ? '_blank' : undefined"
            rel="noopener noreferrer"
          >
            <span class="result-icon-wrap">
              <img v-if="app.iconUrl" class="result-icon" :src="app.iconUrl" :alt="app.name" v-fallback-image="FALLBACK_ICON" />
              <Icon v-else icon="fa-solid fa-cube" class="result-icon-fallback" />
              <Spinner v-if="isAppTaskActive(app)" class="result-spinner" />
            </span>
            <span class="result-name">{{ app.name }}</span>
          </a>
        </div>
      </div>

      <template v-else>
        <AppGrid
          :apps="apps"
          :placement="placement"
          :edit="editMode"
          @edit="editMode = true"
          @update:placement="onPlacementChange"
        />
        <p v-if="apps.length === 0" class="empty">No apps</p>
      </template>
    </template>
  </div>
</template>

<style scoped>
.home {
  min-height: 100%;
  display: flex;
  flex-direction: column;
  padding: 80px 24px 24px;
  box-sizing: border-box;
}

.welcome {
  width: 100%;
  max-width: 848px; /* matches the app grid width (6 columns) */
  margin: 0 auto 28px;
  flex-shrink: 0;
}

.search-wrap {
  display: flex;
  justify-content: center;
  align-items: center;
  min-height: 52px;
  margin-bottom: 28px;
  flex-shrink: 0;
}

.welcome-title {
  margin: 0;
  font-size: 22px;
  font-weight: var(--pankow-font-weight-bold);
}

.welcome-subtext {
  margin: 6px 0 0;
  font-size: 14px;
  color: var(--pankow-color-text-secondary);
}

.done-button {
  position: fixed;
  top: 16px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 5;
  padding: 6px 16px;
  border: 1px solid var(--pankow-color-border);
  border-radius: 999px;
  background: var(--pankow-color-background);
  color: var(--pankow-text-color);
  font-size: 14px;
  font-weight: var(--pankow-font-weight-bold);
  cursor: pointer;
}

.done-button:hover {
  background: var(--pankow-color-background-hover);
}

.empty {
  text-align: center;
  color: var(--pankow-color-text-secondary);
}

.search-results {
  width: 100%;
}

.result-section {
  width: 100%;
  max-width: 640px;
  margin: 0 auto;
  padding: 0;
}

.result-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  font-weight: var(--pankow-font-weight-bold);
  text-transform: uppercase;
  letter-spacing: 0.5px;
  color: var(--pankow-color-text-secondary);
  margin-bottom: 4px;
}

.result-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 12px;
  margin-bottom: 4px;
  border-radius: var(--pankow-border-radius);
  text-decoration: none;
  color: inherit;
  transition: background-color 0.15s ease;
}

.result-item:hover {
  background: var(--pankow-color-background-hover);
}

.result-item.is-selected {
  background: var(--pankow-color-background-hover);
  box-shadow: 0 0 0 2px var(--pankow-color-primary, #007aff) inset;
}

.result-item.disabled {
  opacity: 0.45;
  cursor: default;
}

.result-item.disabled:hover {
  background: transparent;
}

.result-icon-wrap {
  position: relative;
  width: 24px;
  height: 24px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.result-icon {
  width: 24px;
  height: 24px;
  border-radius: 6px;
  object-fit: contain;
}

.result-icon-fallback {
  font-size: 20px;
  color: var(--pankow-color-text-secondary);
}

.result-spinner {
  position: absolute;
  inset: 0;
  margin: auto;
  font-size: 18px;
}

.result-name {
  font-weight: var(--pankow-font-weight-bold);
  font-size: 14px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

@media (max-width: 895px) {
  .home {
    padding: 72px 16px 24px;
  }

  .welcome {
    padding: 0 8px;
    margin-bottom: 20px;
  }

  .search-wrap {
    margin-bottom: 20px;
  }
}
</style>
