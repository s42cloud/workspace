<script setup>

import { ref, onMounted, useTemplateRef, inject } from 'vue';
import { useRouter } from 'vue-router';
import { useNotify, Button, SettingsItem, FormGroup, ProgressBar } from '@cloudron/pankow';
const { notify } = useNotify();
import Section from '../components/Section.vue';
import AppLocationDialog from '../components/AppLocationDialog.vue';
import DomainDialog from '../components/DomainDialog.vue';
import DomainsModel from '../models/DomainsModel.js';
import DashboardModel from '../models/DashboardModel.js';
import AppsModel from '../models/AppsModel.js';
import { requestError } from '../utils.js';
import { sleep } from '@cloudron/pankow/utils';
import { ISTATES } from '../constants.js';

const router = useRouter();
const profile = inject('profile');
const domainsModel = DomainsModel.create();
const dashboardModel = DashboardModel.create();
const appsModel = AppsModel.create();

const domain = ref({});
const domainDialog = useTemplateRef('domainDialog');
const locationDialog = useTemplateRef('locationDialog');
const apps = ref([]);
const appsBusy = ref(true);
const editingApp = ref(null);
const subdomainError = ref({});
const locationTasks = ref({});

function providerLabel(domain) {
  return DomainsModel.prettyProviderName(domain.provider);
}

async function refreshDomains() {
  const [error, result] = await domainsModel.list();
  if (error) {
    notify({ type: 'danger', text: requestError('Could not load domains', error) });
    return;
  }

  const [configError, config] = await dashboardModel.config();
  if (configError) {
    notify({ type: 'danger', text: requestError('Could not load dashboard config', configError) });
    return;
  }

  // s42 only has a single domain object; the main domain contains the dashboard
  domain.value = result.find(d => d.domain === config.adminDomain) || result[0];
}

function onEditDomain() {
  if (domain.value?.domain) domainDialog.value.open(domain.value);
}

function appName(app) {
  return app.label || app.manifest?.title || app.fqdn || app.id;
}

async function refreshApps() {
  const [error, result] = await appsModel.list();
  if (error) {
    notify({ type: 'danger', text: requestError('Could not load apps', error) });
    return;
  }

  apps.value = result;
  resumeLocationTasks();
}

function resumeLocationTasks() {
  for (const app of apps.value) {
    if (app.taskId && app.installationState === ISTATES.PENDING_LOCATION_CHANGE && !locationTasks.value[app.id]?.active) {
      locationTasks.value[app.id] = { active: true, percent: app.progress || 0, message: app.message || '' };
      trackLocationChange(app.id, app.taskId);
    }
  }
}

function onEditApp(app) {
  editingApp.value = app;
  locationDialog.value.open(app);
}

function onLocationSaved(taskId) {
  const app = editingApp.value;
  if (!app) return;

  subdomainError.value[app.id] = '';

  if (taskId) {
    locationTasks.value[app.id] = { active: true, percent: 0, message: 'Queued' };
    trackLocationChange(app.id, taskId);
  } else {
    refreshApps();
  }
}

function isLocationTaskActive(app) {
  return !!locationTasks.value[app.id]?.active;
}

async function trackLocationChange(appId, taskId) {
  while (true) {
    const [error, task] = await appsModel.getAppTask(appId, taskId);
    if (error) {
      // transient failures are expected, keep polling until task status is available
      await sleep(2000);
      continue;
    }

    locationTasks.value[appId] = {
      active: task.active,
      percent: task.percent || 0,
      message: task.message || '',
    };

    if (!task.active) {
      if (task.error) subdomainError.value[appId] = task.error.message || 'Location change failed';
      break;
    }

    await sleep(2000);
  }

  await refreshApps();
}

onMounted(async function () {
  if (!profile.value.isAtLeastAdmin) return router.replace('/');

  await refreshDomains();

  await refreshApps();
  appsBusy.value = false;
});

</script>

<template>
  <div class="dns-view">
    <AppLocationDialog ref="locationDialog" @success="onLocationSaved" />
    <DomainDialog ref="domainDialog" @success="refreshDomains()" />

    <Section>
      <template #header-title>
        <span class="dns-title">
          <Button tool plain icon="fa-solid fa-arrow-left" :href="'#/settings'" />
          <span>{{ 'DNS' }}</span>
        </span>
      </template>

      <SettingsItem>
        <FormGroup>
          <label>{{ 'Domain' }}</label>
          <div>
            <template v-if="domain.domain">
              {{ domain.domain }} <span class="text-muted">{{ providerLabel(domain) }}</span>
            </template>
            <span v-else>&nbsp;</span>
          </div>
        </FormGroup>
        <div style="display: flex; align-items: center">
          <Button tool plain @click="onEditDomain()">{{ 'Edit' }}</Button>
        </div>
      </SettingsItem>
    </Section>

    <Section title="Apps">
      <ProgressBar v-if="appsBusy" mode="indeterminate" :show-label="false" :slim="true" :show-track="false" />
      <template v-else>
        <SettingsItem v-for="app in apps" :key="app.id">
          <FormGroup>
            <label>{{ appName(app) }}</label>
            <div>
              <span v-if="app.subdomain">{{ app.subdomain }}</span><span class="text-muted">{{ (app.subdomain ? '.' : '') + app.domain }}</span>
            </div>
          </FormGroup>
          <div style="display: flex; align-items: center">
            <Button tool plain :disabled="isLocationTaskActive(app) || !!app.taskId" @click="onEditApp(app)">Edit</Button>
          </div>
          <template #bottom>
            <div class="error-label" v-if="subdomainError[app.id]">{{ subdomainError[app.id] }}</div>
            <div v-if="isLocationTaskActive(app)" class="location-progress">
              <ProgressBar :value="locationTasks[app.id].percent" :busy="true" />
              <div>{{ locationTasks[app.id].message }}</div>
            </div>
          </template>
        </SettingsItem>
      </template>
    </Section>
  </div>
</template>

<style scoped>

.dns-view {
  max-width: 720px;
  width: 100%;
  margin: 0 auto;
  padding: var(--header-offset) 24px 48px;
  box-sizing: border-box;
}

.dns-title {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.location-progress {
  margin-left: 30px;
}

</style>
