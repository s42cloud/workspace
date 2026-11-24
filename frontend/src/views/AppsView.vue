<script setup>
import { ref, onMounted, onUnmounted, inject, useTemplateRef } from 'vue';
import { useRouter } from 'vue-router';
import { useNotify, Button, ProgressBar, Switch, SettingsItem, FormGroup, Dialog } from '@cloudron/pankow';
import Section from '../components/Section.vue';
import { get, post } from '../api.js';

const { notify } = useNotify();
const router = useRouter();
const profile = inject('profile');
const refreshApps = inject('refreshApps');

const busy = ref(true);
const apps = ref([]);
const logsDialog = useTemplateRef('logsDialog');
const logsTitle = ref('');
const logsText = ref('');
let timer = null;

const STATE_LABELS = { running: 'Running', backoff: 'Restarting after a crash', stopping: 'Stopping', stopped: 'Stopped' };

function stateLabel(app) {
  if (!app.enabled) return 'Disabled';
  if (!app.fqdn) return 'Waiting for a domain';
  if (!app.process) return 'Not started';
  const label = STATE_LABELS[app.process.state] || app.process.state;
  return app.process.restarts ? `${label} · ${app.process.restarts} restarts` : label;
}

async function refresh() {
  const result = await get('/api/admin/apps');
  if (!result.ok) return notify({ type: 'danger', text: result.message || 'Could not load apps' });
  apps.value = result.body.apps;
}

async function onToggle(app, enabled) {
  const result = await post(`/api/admin/apps/${app.id}`, { enabled });
  if (!result.ok) {
    app.enabled = !enabled;
    return notify({ type: 'danger', text: result.message || 'Could not change app' });
  }
  await refresh();
  refreshApps();
}

async function onRestart(app) {
  const result = await post(`/api/admin/apps/${app.id}/restart`, {});
  if (!result.ok) return notify({ type: 'danger', text: result.message || 'Could not restart app' });
  await refresh();
}

async function onLogs(name, title) {
  logsTitle.value = `${title} logs`;
  logsText.value = 'Loading...';
  logsDialog.value.open();
  const result = await get(`/api/admin/logs/${name}?lines=500`);
  logsText.value = result.ok ? (result.body.lines || 'No logs yet') : (result.message || 'Could not load logs');
}

onMounted(async function () {
  if (!profile.value.isAtLeastAdmin) return router.replace('/');
  await refresh();
  busy.value = false;
  timer = setInterval(refresh, 5000);
});

onUnmounted(() => clearInterval(timer));
</script>

<template>
  <div class="settings-page">
    <Dialog ref="logsDialog" :title="logsTitle" reject-label="Close" reject-style="secondary">
      <pre class="logs">{{ logsText }}</pre>
    </Dialog>

    <Section>
      <template #header-title>
        <span class="settings-page-title">
          <Button tool plain icon="fa-solid fa-arrow-left" :href="'#/settings'" />
          <span>Apps</span>
        </span>
      </template>
      <template #header-buttons>
        <Button tool outline secondary @click="onLogs('hub', 'Hub')">Hub logs</Button>
        <Button tool outline secondary @click="onLogs('caddy', 'Proxy')">Proxy logs</Button>
      </template>

      <ProgressBar v-if="busy" mode="indeterminate" :show-label="false" :slim="true" :show-track="false" />

      <SettingsItem v-for="app in apps" :key="app.id">
        <FormGroup>
          <label class="app-label">
            <img :src="app.iconUrl" alt="" width="24" height="24" />
            <a v-if="app.origin && app.enabled" :href="app.origin" target="_blank" rel="noopener noreferrer">{{ app.label }}</a>
            <span v-else>{{ app.label }}</span>
          </label>
          <div class="text-muted">{{ app.subdomain }} · {{ stateLabel(app) }}</div>
        </FormGroup>
        <div class="app-actions">
          <Button tool plain secondary icon="fa-solid fa-align-left" title="Logs" @click="onLogs(app.id, app.label)" />
          <Button tool plain secondary icon="fa-solid fa-rotate-right" title="Restart" :disabled="!app.enabled || !app.process" @click="onRestart(app)" />
          <Switch :model-value="app.enabled" @update:model-value="value => onToggle(app, value)" />
        </div>
      </SettingsItem>
    </Section>
  </div>
</template>

<style scoped>
.app-label {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.app-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.logs {
  max-height: 60vh;
  max-width: 80vw;
  overflow: auto;
  font-size: 12px;
  white-space: pre-wrap;
  word-break: break-all;
}
</style>
