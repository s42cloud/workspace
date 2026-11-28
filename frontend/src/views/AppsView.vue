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
const envDialog = useTemplateRef('envDialog');
const envApp = ref(null);
const envText = ref('');
const envBusy = ref(false);
const envError = ref('');

// KEY=value per line, # starts a comment
function parseEnv(text) {
  const env = {};
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const index = line.indexOf('=');
    if (index < 1) throw new Error(`Not KEY=value: ${line}`);
    env[line.slice(0, index).trim()] = line.slice(index + 1).trim();
  }
  return env;
}

async function onEnv(app) {
  envApp.value = app;
  envError.value = '';
  envText.value = '';
  envDialog.value.open();
  const result = await get(`/api/admin/apps/${app.id}/env`);
  if (!result.ok) return envError.value = result.message || 'Could not load the environment';
  envText.value = Object.entries(result.body.env).map(([ name, value ]) => `${name}=${value}`).join('\n');
}

async function onEnvSave() {
  let env;
  try {
    env = parseEnv(envText.value);
  } catch (error) {
    envError.value = error.message;
    return;
  }

  envBusy.value = true;
  envError.value = '';
  const result = await post(`/api/admin/apps/${envApp.value.id}/env`, { env });
  envBusy.value = false;
  if (!result.ok) return envError.value = result.message || 'Could not save the environment';

  envDialog.value.close();
  notify({ type: 'success', text: `${envApp.value.label} restarts with the new environment` });
  await refresh();
}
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

    <Dialog ref="envDialog" :title="envApp ? `${envApp.label} environment` : ''"
      confirm-label="Save and restart" :confirm-busy="envBusy" :confirm-active="!envBusy"
      reject-label="Cancel" reject-style="secondary" @confirm="onEnvSave">
      <p class="text-muted">Extra env vars for the app, one <code>NAME=value</code> per line. Lines starting with # are ignored.</p>
      <textarea v-model="envText" class="env-text" rows="8" spellcheck="false" :placeholder="envApp?.envHint || 'NAME=value'"></textarea>
      <div v-if="envError" class="error-label">{{ envError }}</div>
    </Dialog>

    <Section>
      <template #header-title>
        <span class="settings-page-title">
          <Button tool plain icon="fa-solid fa-arrow-left" :href="'#/settings'" />
          <span>Apps</span>
        </span>
      </template>
      <template #header-buttons>
        <Button tool outline secondary @click="onLogs('workspace', 'Workspace')">Workspace logs</Button>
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
          <Button tool plain secondary icon="fa-solid fa-sliders" title="Environment" @click="onEnv(app)" />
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

.env-text {
  width: min(560px, 80vw);
  box-sizing: border-box;
  font-family: monospace;
  font-size: 13px;
  padding: 8px;
  border: 1px solid var(--pankow-input-border-color);
  border-radius: var(--pankow-border-radius);
  background: transparent;
  color: inherit;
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
