<script setup>

import { ref, computed, onMounted, onUnmounted, useTemplateRef, inject } from 'vue';
import { useRouter } from 'vue-router';
import { useNotify, Button, Dialog, Checkbox, ProgressBar, RadioButton, MultiSelect, FormGroup, SettingsItem, ListItem, Icon } from '@cloudron/pankow';
const { notify } = useNotify();
import { prettyDate } from '@cloudron/pankow/utils';
import { TASK_TYPES, ISTATES } from '../constants.js';
import Section from '../components/Section.vue';
import AppsModel from '../models/AppsModel.js';
import UpdaterModel from '../models/UpdaterModel.js';
import TasksModel from '../models/TasksModel.js';
import DashboardModel from '../models/DashboardModel.js';
import { cronDays, cronHours, parseSchedule, prettySchedule, requestError } from '../utils.js';

const router = useRouter();
const profile = inject('profile');

const appsModel = AppsModel.create();
const updaterModel = UpdaterModel.create();
const tasksModel = TasksModel.create();
const dashboardModel = DashboardModel.create();

const updateDialog = useTemplateRef('updateDialog');
const configureDialog = useTemplateRef('configureDialog');
const appUpdateDialog = useTemplateRef('appUpdateDialog');

// Platform update
const ready = ref(false);
const version = ref('');
const pendingUpdate = ref(null);
const currentSchedule = ref('');
const currentPolicy = ref('');
const updateBusy = ref(false);
const checkingBusy = ref(false);
const skipBackup = ref(false);
const updateError = ref('');
const updateCheckError = ref('');
const stopError = ref('');
const lastTask = ref({});

// Apps
const appsBusy = ref(true);
const apps = ref([]);
const currentApp = ref(null);
const appUpdateBusy = ref(false);
const appUpdateError = ref('');
const submittingAppId = ref('');
let appsPollTimer = null;

// Autoupdate config dialog
const configureBusy = ref(false);
const configureError = ref('');
const configurePolicy = ref('');
const configureDays = ref([]);
const configureHours = ref([]);

const canUpdate = computed(() => {
  return apps.value.every(function (app) {
    return app.installationState === ISTATES.ERROR || app.installationState === ISTATES.INSTALLED;
  });
});

const inProgressApps = computed(() => {
  return apps.value.filter(function (app) {
    return app.installationState !== ISTATES.ERROR && app.installationState !== ISTATES.INSTALLED;
  });
});

function appName(app) {
  return app.label || app.manifest?.title || app.fqdn;
}

function isAppUpdating(app) {
  return app.installationState === ISTATES.PENDING_UPDATE || app.id === submittingAppId.value;
}

function prettyPolicy() {
  if (currentPolicy.value === 'never') return 'Disabled';
  return prettySchedule(currentSchedule.value);
}

function appActions(app) {
  if (isAppUpdating(app)) return [];

  const actions = [];

  if (app.appStoreId || app.versionsUrl) {
    actions.push({
      icon: 'fa-solid fa-arrows-rotate',
      label: 'Check for updates',
      action: onCheckApp.bind(null, app),
    });
  }

  if (app.updateInfo) {
    actions.push({
      icon: 'fa-solid fa-circle-up',
      label: 'Update',
      action: onShowAppUpdate.bind(null, app),
    });
  }

  return actions;
}

async function refreshPendingUpdateInfo() {
  const [error, result] = await updaterModel.getBoxUpdate();
  if (error) {
    notify({ type: 'danger', text: requestError('Could not get update info', error) });
    return;
  }

  updateError.value = '';
  stopError.value = '';
  updateCheckError.value = '';

  pendingUpdate.value = result || null;
}

async function refreshAutoupdateConfig() {
  const [error, result] = await updaterModel.getAutoupdateConfig();
  if (error) {
    notify({ type: 'danger', text: requestError('Could not get autoupdate config', error) });
    return;
  }

  currentSchedule.value = result.schedule;
  currentPolicy.value = result.policy;
}

async function refreshApps() {
  const [error, result] = await appsModel.list();
  if (error) {
    notify({ type: 'danger', text: requestError('Could not load apps', error) });
    return;
  }

  apps.value = result.slice().sort((a, b) => appName(a).localeCompare(appName(b)));

  // once the submitted app's update actually kicks off (or finishes), drop the "starting" state
  if (submittingAppId.value) {
    const submitted = apps.value.find(a => a.id === submittingAppId.value);
    if (!submitted || submitted.installationState !== ISTATES.INSTALLED || !submitted.updateInfo) submittingAppId.value = '';
  }
}

function scheduleAppsPoll() {
  appsPollTimer = setTimeout(async function () {
    appsPollTimer = null;
    await refreshApps();
    scheduleAppsPoll();
  }, 2000);
}

function stopAppsPoll() {
  if (appsPollTimer) {
    clearTimeout(appsPollTimer);
    appsPollTimer = null;
  }
}

async function refreshTasks() {
  const [error, result] = await tasksModel.getByType(TASK_TYPES.TASK_UPDATE);
  if (error) {
    notify({ type: 'danger', text: requestError('Could not refresh update tasks', error) });
    return;
  }

  lastTask.value = result[0] || {};
  if (result.length && !result[0].active && !result[0].success) updateError.value = result[0].error?.message || '';

  updateBusy.value = lastTask.value.active;

  if (lastTask.value.active) waitForTask();
}

async function waitForTask() {
  if (!lastTask.value.id) return;

  const [error, result] = await tasksModel.get(lastTask.value.id);
  if (error) {
    setTimeout(waitForTask, 2000);
    return console.error(error);
  }

  lastTask.value = result;

  if (!result.active) {
    await refreshPendingUpdateInfo();
    await refreshTasks();
    return;
  }

  setTimeout(waitForTask, 2000);
}

async function onCheck() {
  checkingBusy.value = true;
  updateCheckError.value = '';

  const [error] = await updaterModel.checkBoxUpdate();
  if (error) {
    updateCheckError.value = error.body?.message || 'Internal error';
    checkingBusy.value = false;
    return;
  }

  await refreshPendingUpdateInfo();
  checkingBusy.value = false;
}

function onShowUpdate() {
  skipBackup.value = false;
  updateDialog.value.open();
}

async function onSubmitUpdate() {
  updateError.value = '';
  updateBusy.value = true;

  const [error] = await updaterModel.update(skipBackup.value);
  if (error) {
    updateBusy.value = false;
    updateDialog.value.close();
    updateError.value = requestError('Could not start update', error);
    return;
  }

  await refreshTasks();

  updateDialog.value.close();
}

async function onStop() {
  const [error] = await tasksModel.stop(lastTask.value.id);
  if (error) {
    if (error.status === 409) stopError.value = 'No update is currently in progress';
    else stopError.value = error.message || 'Internal error';
    return;
  }

  updateBusy.value = false;
}

function onShowConfigure() {
  configurePolicy.value = currentPolicy.value || 'never';

  if (currentPolicy.value !== 'never') {
    const result = parseSchedule(currentSchedule.value);
    configureDays.value = result.days;
    configureHours.value = result.hours;
  }

  configureDialog.value.open();
}

async function onSubmitConfigure() {
  let schedule = currentSchedule.value || '00 00 1,3,5,23 * * *';
  const policy = configurePolicy.value;

  if (policy !== 'never') {
    let daysPattern;
    if (configureDays.value.length === 7) daysPattern = '*';
    else daysPattern = configureDays.value.join(',');

    let hoursPattern;
    if (configureHours.value.length === 24) hoursPattern = '*';
    else hoursPattern = configureHours.value.join(',');

    schedule = '00 00 ' + hoursPattern + ' * * ' + daysPattern;
  }

  configureBusy.value = true;
  const [error] = await updaterModel.setAutoupdateConfig(schedule, policy);
  if (error) {
    configureError.value = requestError('Could not set autoupdate config', error);
    configureBusy.value = false;
    return console.error(error);
  }

  await refreshAutoupdateConfig();

  configureBusy.value = false;
  configureDialog.value.close();
}

async function onCheckApp(app) {
  const [error] = await appsModel.checkUpdate(app.id);
  if (error) {
    notify({ type: 'danger', text: requestError('Could not check for updates', error) });
    return;
  }

  await refreshApps();
}

function onShowAppUpdate(app) {
  currentApp.value = app;
  appUpdateBusy.value = false;
  appUpdateError.value = '';
  skipBackup.value = false;

  appUpdateDialog.value.open();
}

async function onSubmitAppUpdate() {
  const app = currentApp.value;
  if (!app) return;

  appUpdateBusy.value = true;
  appUpdateError.value = '';

  let appData = '';
  if (app.appStoreId) {
    appData = { manifest: app.updateInfo.manifest };
  } else if (app.versionsUrl) {
    appData = { versionsUrl: `${app.versionsUrl}@${app.updateInfo.manifest.version}` };
  }

  const [error] = await appsModel.update(app.id, appData, skipBackup.value);
  if (error) {
    appUpdateBusy.value = false;
    if (error.status !== 202) appUpdateError.value = requestError('Could not update app', error);
    return console.error(error);
  }

  appUpdateDialog.value.close();

  // the task may take a few seconds to kick off; the poll loop picks up the state change
  submittingAppId.value = app.id;
}

onMounted(async function () {
  if (!profile.value.isAtLeastAdmin) return router.replace('/');

  const [error, result] = await dashboardModel.config();
  if (error) return console.error(error);

  version.value = result.version;

  await Promise.all([
    refreshPendingUpdateInfo(),
    refreshAutoupdateConfig(),
    refreshApps(),
    refreshTasks(),
  ]);

  appsBusy.value = false;
  ready.value = true;

  scheduleAppsPoll();
});

onUnmounted(function () {
  stopAppsPoll();
});

</script>

<template>
  <div class="updates-view">
    <Dialog ref="updateDialog"
      :title="'Update Cloudron'"
      :confirm-label="'Update'"
      :confirm-active="canUpdate"
      :confirm-busy="updateBusy"
      :confirm-style="pendingUpdate?.unstable ? 'danger' : 'primary'"
      :reject-label="'Cancel'"
      :reject-active="!updateBusy"
      reject-style="secondary"
      @confirm="onSubmitUpdate()"
    >
      <div v-if="pendingUpdate && canUpdate">
        <h3>Version {{ pendingUpdate.version }} is available</h3>
        <p v-if="pendingUpdate.unstable" class="error-label">This is an unstable update. Use with caution.</p>

        <div>Changes:</div>
        <div class="changelog-container">
          <ul class="changelogs">
            <li v-for="change in pendingUpdate.changelog" :key="change" v-safe-markdown="change"></li>
          </ul>
        </div>

        <Checkbox class="skip-backup" v-model="skipBackup" label="Skip backup" />
      </div>
      <div v-else>
        <p>Some apps are busy and block the update:</p>
        <ul>
          <li v-for="app in inProgressApps" :key="app.id">{{ appName(app) }}</li>
        </ul>
        <span>Wait for the tasks above to finish before updating.</span>
        <br />
        <br />
      </div>
    </Dialog>

    <Dialog ref="configureDialog"
      :title="'Automatic updates'"
      :confirm-label="'Save'"
      :confirm-active="configurePolicy === 'never' ? true : (configureHours.length > 0 && configureDays.length > 0)"
      :confirm-busy="configureBusy"
      :reject-label="'Cancel'"
      :reject-active="!configureBusy"
      reject-style="secondary"
      @confirm="onSubmitConfigure()"
    >
      <FormGroup>
        <p class="error-label" v-if="configureError">{{ configureError }}</p>

        <label>Policy</label>
        <div>Choose what gets updated automatically.</div>
        <div style="padding-top: 10px">
          <RadioButton v-model="configurePolicy" value="never" label="Disabled" />
          <RadioButton v-model="configurePolicy" value="apps_only" label="Apps only" />
          <RadioButton v-model="configurePolicy" value="platform_and_apps" label="Platform and apps" />
        </div>
      </FormGroup>

      <FormGroup>
        <div v-if="configurePolicy !== 'never'">
          <label>Schedule</label>
          <div style="display: flex; gap: 10px; align-items: center; margin-top: 12px">
            <div>Days: <MultiSelect v-model="configureDays" :options="cronDays" option-label="name" option-key="id" /></div>
            <div>Hours: <MultiSelect v-model="configureHours" :options="cronHours" option-label="name" option-key="id" /></div>
          </div>
          <div v-if="!(configureHours.length !== 0 && configureDays.length !== 0)" class="error-label">Select at least one day and one hour.</div>
        </div>
      </FormGroup>
    </Dialog>

    <Dialog ref="appUpdateDialog"
      :title="currentApp ? `Update ${appName(currentApp)}` : 'Update app'"
      :confirm-label="'Update'"
      :confirm-active="!appUpdateBusy"
      :confirm-busy="appUpdateBusy"
      :confirm-style="currentApp?.updateInfo?.unstable ? 'danger' : 'primary'"
      :reject-label="'Cancel'"
      :reject-active="!appUpdateBusy"
      reject-style="secondary"
      @confirm="onSubmitAppUpdate()"
    >
      <div v-if="currentApp?.updateInfo">
        <p v-if="currentApp.updateInfo.unstable" class="error-label">This is an unstable update. Use with caution.</p>
        <div>Changes in version {{ currentApp.updateInfo.manifest.version }}:</div>
        <div class="changelog-container" v-safe-markdown="currentApp.updateInfo.manifest.changelog"></div>
        <Checkbox class="skip-backup" v-model="skipBackup" label="Skip backup" />
        <p v-if="appUpdateError" class="error-label">{{ appUpdateError }}</p>
      </div>
    </Dialog>

    <Section title="Updates">
      <template #header-title>
        <span class="updates-title">
          <Button tool plain icon="fa-solid fa-arrow-left" :href="'#/settings'" />
          <span>Updates</span>
        </span>
      </template>

      <SettingsItem v-if="ready">
        <div>
          <label>S42 version</label>
          <span>{{ version }} <span v-if="!pendingUpdate">(Up to date)</span></span>
        </div>
        <div style="display: flex; align-items: center; gap: 10px">
          <Button plain :disabled="checkingBusy" :loading="checkingBusy" v-if="!updateBusy" @click="onCheck()">Check for updates</Button>
          <Button :danger="pendingUpdate?.unstable" :success="!pendingUpdate?.unstable" v-if="pendingUpdate && pendingUpdate.version !== version && !updateBusy" @click="onShowUpdate()">Update available</Button>
        </div>
      </SettingsItem>

      <SettingsItem v-if="ready">
        <div>
          <label>Automatic updates</label>
          <span>{{ prettyPolicy() }}</span>
        </div>
        <div style="display: flex; align-items: center">
          <Button tool plain @click="onShowConfigure()">Edit</Button>
        </div>
      </SettingsItem>

      <ProgressBar v-if="updateBusy && lastTask" :value="lastTask.percent" :busy="true" />
      <p v-if="updateBusy && lastTask">{{ lastTask.message }}</p>

      <div class="error-label" v-if="stopError">{{ stopError }}</div>
      <div class="error-label" v-if="updateCheckError">{{ updateCheckError }}</div>
      <div class="error-label" v-if="updateError">{{ updateError }}</div>

      <div class="button-bar" v-if="ready && updateBusy">
        <Button danger @click="onStop()">Stop update</Button>
      </div>
    </Section>

    <h3 class="apps-header">Apps</h3>
    <ProgressBar v-if="appsBusy" mode="indeterminate" :show-label="false" :slim="true" :show-track="false" />
    <div v-else-if="apps.length === 0" class="updates-placeholder">No apps installed</div>
    <div v-else class="apps-list">
      <ListItem
        v-for="app in apps"
        :key="app.id"
        :actions="appActions(app)"
      >
        <template #left>
          <img v-if="app.iconUrl" :src="app.iconUrl" :alt="appName(app)" class="app-icon" />
          <Icon v-else icon="fa-solid fa-cube" class="app-icon-fallback" />
        </template>
        <template #label>
          <span>{{ appName(app) }}</span>
        </template>
        <template #subtext>
          <template v-if="app.installationState === ISTATES.PENDING_UPDATE">
            <div class="app-update-progress">
              <ProgressBar v-if="app.progress > 0" :value="app.progress" :busy="true" :slim="true" :show-label="false" />
              <ProgressBar v-else mode="indeterminate" :slim="true" :show-label="false" />
              <span>{{ app.message || 'Updating…' }}</span>
            </div>
          </template>
          <template v-else-if="app.id === submittingAppId">
            <div class="app-update-progress">
              <ProgressBar mode="indeterminate" :slim="true" :show-label="false" />
              <span>Starting update…</span>
            </div>
          </template>
          <template v-else>
            <span v-if="app.manifest?.version">v{{ app.manifest.version }}</span>
            <span v-if="app.updateTime"> · Updated {{ prettyDate(app.updateTime) }}</span>
            <span v-if="app.updateInfo" class="text-success"> · Update available: v{{ app.updateInfo.manifest.version }}</span>
            <span v-if="!app.appStoreId && !app.versionsUrl" class="text-muted"> · Custom app (manual update)</span>
          </template>
        </template>
      </ListItem>
    </div>
  </div>
</template>

<style scoped>

.updates-view {
  max-width: 720px;
  width: 100%;
  margin: 0 auto;
  padding: var(--header-offset) 24px 48px;
  box-sizing: border-box;
}

.updates-title {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.apps-header {
  margin: 12px 0 12px 15px;
  font-size: 18px;
}

.updates-placeholder {
  text-align: center;
  margin-top: 80px;
}

.apps-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.app-icon {
  width: 36px;
  height: 36px;
  border-radius: 5px;
  object-fit: cover;
}

.app-icon-fallback {
  font-size: 36px;
  color: var(--pankow-color-text-secondary);
}

.app-update-progress {
  margin-left: 30px;
}

.error-label {
  color: var(--pankow-color-danger, #dc3545);
  padding-bottom: 10px;
}

.text-success {
  color: var(--pankow-color-success, #00c383);
}

.text-muted {
  color: var(--pankow-color-text-secondary);
}

.button-bar {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}

.skip-backup {
  padding-top: 10px;
}

.changelog-container {
  overflow: auto;
  max-height: 20lh;
  padding-right: 0.5rem; /* space so scrollbar doesn't overlap text */
  margin-bottom: 10px;
}

</style>

<style>

.changelogs {
  padding-left: 15px;
}

.changelogs > li > p {
  margin: 0;
  padding: 2px;
}

.changelog-container > ul {
  margin-bottom: 0;
}

</style>
