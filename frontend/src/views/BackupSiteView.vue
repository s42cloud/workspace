<script setup>

import { ref, onMounted, onUnmounted, computed, useTemplateRef, inject } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useNotify, Button, ProgressBar, FormGroup, TextInput, MaskedInput, Checkbox, MultiSelect, SingleSelect, SaveIndicator, InputDialog, SettingsItem, Radiobutton, Dialog } from '@cloudron/pankow';
import { prettyBinarySize, prettyLongDate } from '@cloudron/pankow/utils';
const { notify } = useNotify();
import Section from '../components/Section.vue';
import EditableField from '../components/EditableField.vue';
import BackupSitesModel from '../models/BackupSitesModel.js';
import SystemModel from '../models/SystemModel.js';
import TasksModel from '../models/TasksModel.js';
import { TASK_TYPES } from '../constants.js';
import { s3like, mountlike, cronDays, cronHours, parseSchedule, prettySchedule, requestError } from '../utils.js';

const route = useRoute();
const router = useRouter();
const profile = inject('profile');
const dashboardUrl = inject('dashboardUrl');

const backupSitesModel = BackupSitesModel.create();
const systemModel = SystemModel.create();
const tasksModel = TasksModel.create();
const inputDialog = useTemplateRef('inputDialog');

let taskPollTimer = null; // setTimeout handle for active backup task polling

const site = ref({});
const busy = ref(true);
const backupLogsMenu = ref([]);
// config form state
const configError = ref({});
const configBusy = ref(false);
const configDialog = useTemplateRef('configDialog');
// limits form state
const limitsError = ref({});
const limitsBusy = ref(false);
const savingName = ref(false);
const nameError = ref('');
const name = ref('');
const minMemoryLimit = ref(1024 * 1024 * 1024);
const maxMemoryLimit = ref(minMemoryLimit.value);
const memoryLimit = ref(0);
const uploadPartSize = ref(0);
const syncConcurrency = ref(0);
const downloadConcurrency = ref(0);
const copyConcurrency = ref(0);
const accessKeyId = ref('');
const secretAccessKey = ref('');
const mountOptionsUsername = ref('');
const mountOptionsPassword = ref('');
const mountOptionsUser = ref('');
const mountOptionsPrivateKey = ref('');
const useHardlinks = ref(false);
const chown = ref(false);
const preserveAttributes = ref(false);

const originalMemoryLimit = ref(0);
const originalUploadPartSize = ref(0);
const originalSyncConcurrency = ref(0);
const originalDownloadConcurrency = ref(0);
const originalCopyConcurrency = ref(0);
const originalAccessKeyId = ref('');
const originalMountOptionsUsername = ref('');
const originalMountOptionsUser = ref('');
const originalUseHardlinks = ref(false);
const originalChown = ref(false);
const originalPreserveAttributes = ref(false);

const isConfigDirty = computed(() => {
  if (s3like(site.value.provider) && accessKeyId.value !== originalAccessKeyId.value) return true;
  if (site.value.provider === 'cifs' && mountOptionsUsername.value !== originalMountOptionsUsername.value) return true;
  if (site.value.provider === 'sshfs' && mountOptionsUser.value !== originalMountOptionsUser.value) return true;
  if ((site.value.provider === 'filesystem' || mountlike(site.value.provider)) && site.value.format === 'rsync' && useHardlinks.value !== originalUseHardlinks.value) return true;
  if ((site.value.provider === 'mountpoint' || site.value.provider === 'cifs') && site.value.format === 'rsync' && preserveAttributes.value !== originalPreserveAttributes.value) return true;
  if (site.value.provider === 'mountpoint' && site.value.format === 'rsync' && chown.value !== originalChown.value) return true;
  if (s3like(site.value.provider) && secretAccessKey.value) return true;
  if (site.value.provider === 'cifs' && mountOptionsPassword.value) return true;
  if (site.value.provider === 'sshfs' && mountOptionsPrivateKey.value) return true;
  return false;
});

// per-limit editing state
const editingLimits = ref({ memoryLimit: false, uploadPartSize: false, syncConcurrency: false, downloadConcurrency: false, copyConcurrency: false });
const draftLimits = ref({ memoryLimit: 0, uploadPartSize: 0, syncConcurrency: 0, downloadConcurrency: 0, copyConcurrency: 0 });
const limitRefs = {
  memoryLimit,
  uploadPartSize,
  syncConcurrency,
  downloadConcurrency,
  copyConcurrency,
};

function startLimitEdit(field) {
  limitsError.value = {};
  draftLimits.value[field] = limitRefs[field].value;
  editingLimits.value[field] = true;
}

function cancelLimitEdit(field) {
  limitsError.value = {};
  editingLimits.value[field] = false;
}

function isLimitDirty(field) {
  return parseInt(draftLimits.value[field]) !== limitRefs[field].value;
}

async function onNameSave(newName) {
  nameError.value = '';

  savingName.value = true;

  const [error] = await backupSitesModel.setName(site.value.id, newName);
  savingName.value = false;
  if (error) {
    nameError.value = requestError('Could not set name', error);
    return;
  }

  name.value = newName;
  site.value.name = newName;
}

function openConfigDialog() {
  configError.value = {};
  secretAccessKey.value = null;
  mountOptionsPassword.value = null;
  mountOptionsPrivateKey.value = null;
  configDialog.value.open();
}

async function saveConfig() {
  if (!isConfigDirty.value) return;

  configBusy.value = true;

  const data = site.value.config || {};

  if (s3like(site.value.provider)) {
    data.accessKeyId = accessKeyId.value;
    if (secretAccessKey.value) data.secretAccessKey = secretAccessKey.value;
  }

  if (site.value.provider === 'cifs') {
    data.mountOptions = data.mountOptions || {};
    data.mountOptions.username = mountOptionsUsername.value;
    if (mountOptionsPassword.value) data.mountOptions.password = mountOptionsPassword.value;
  }

  if (site.value.provider === 'sshfs') {
    data.mountOptions = data.mountOptions || {};
    data.mountOptions.user = mountOptionsUser.value;
    if (mountOptionsPrivateKey.value) data.mountOptions.privateKey = mountOptionsPrivateKey.value;
  }

  if ((site.value.provider === 'filesystem' || mountlike(site.value.provider)) && site.value.format === 'rsync') {
    data.noHardlinks = !useHardlinks.value;
  }

  if ((site.value.provider === 'mountpoint' || site.value.provider === 'cifs') && site.value.format === 'rsync') {
    data.preserveAttributes = preserveAttributes.value;
  }

  if (site.value.provider === 'mountpoint' && site.value.format === 'rsync') {
    data.chown = chown.value;
  }

  if (Object.keys(data).length) {
    const [error] = await backupSitesModel.setConfig(site.value.id, data);
    if (error) {
      configError.value.generic = requestError('Could not set config', error);
      configBusy.value = false;
      return;
    }
  }

  if (s3like(site.value.provider)) originalAccessKeyId.value = accessKeyId.value;
  if (site.value.provider === 'cifs') originalMountOptionsUsername.value = mountOptionsUsername.value;
  if (site.value.provider === 'sshfs') originalMountOptionsUser.value = mountOptionsUser.value;
  if ((site.value.provider === 'filesystem' || mountlike(site.value.provider)) && site.value.format === 'rsync') originalUseHardlinks.value = useHardlinks.value;
  if ((site.value.provider === 'mountpoint' || site.value.provider === 'cifs') && site.value.format === 'rsync') originalPreserveAttributes.value = preserveAttributes.value;
  if (site.value.provider === 'mountpoint' && site.value.format === 'rsync') originalChown.value = chown.value;
  secretAccessKey.value = '';
  mountOptionsPassword.value = '';
  mountOptionsPrivateKey.value = '';

  configError.value = {};
  configBusy.value = false;
  configDialog.value.close();
}

async function saveLimit(field) {
  limitsBusy.value = true;
  limitsError.value = {};

  limitRefs[field].value = parseInt(draftLimits.value[field]);

  const limits = {
    memoryLimit: parseInt(memoryLimit.value),
    uploadPartSize: parseInt(uploadPartSize.value),
    syncConcurrency: parseInt(syncConcurrency.value),
    downloadConcurrency: parseInt(downloadConcurrency.value),
    copyConcurrency: parseInt(copyConcurrency.value),
  };

  const [error] = await backupSitesModel.setLimits(site.value.id, limits);
  if (error) {
    limitsError.value[field] = requestError('Could not set limit', error);
    limitsBusy.value = false;
    return console.error(error);
  }

  originalMemoryLimit.value = parseInt(memoryLimit.value);
  originalUploadPartSize.value = parseInt(uploadPartSize.value);
  originalSyncConcurrency.value = parseInt(syncConcurrency.value);
  originalDownloadConcurrency.value = parseInt(downloadConcurrency.value);
  originalCopyConcurrency.value = parseInt(copyConcurrency.value);

  limitsError.value = {};
  limitsBusy.value = false;
  editingLimits.value[field] = false;
}

// schedule form state
const scheduleError = ref('');
const scheduleBusy = ref(false);
const scheduleSaveIndicator = useTemplateRef('scheduleSaveIndicator');
const scheduleDialog = useTemplateRef('scheduleDialog');
const scheduleType = ref('');
const days = ref([]);
const hours = ref([]);

const originalScheduleType = ref('');
const originalDays = ref([]);
const originalHours = ref([]);

// retention state
const configureRetention = ref('');
const originalConfigureRetention = ref('');
const retentionBusy = ref(false);
const retentionSaveIndicator = useTemplateRef('retentionSaveIndicator');

function arraysEqual(a, b) {
  if (a.length !== b.length) return false;
  const sa = [...a].sort();
  const sb = [...b].sort();
  return sa.every((v, i) => v === sb[i]);
}

const isScheduleValid = computed(() => {
  return scheduleType.value === 'never' || (days.value.length > 0 && hours.value.length > 0);
});

const isScheduleDirty = computed(() => {
  if (scheduleType.value !== originalScheduleType.value) return true;
  if (!arraysEqual(days.value, originalDays.value)) return true;
  if (!arraysEqual(hours.value, originalHours.value)) return true;
  return false;
});

function openScheduleDialog() {
  scheduleError.value = '';
  scheduleDialog.value.open();
}

async function saveSchedule() {
  if (!isScheduleValid.value || !isScheduleDirty.value) return;

  scheduleBusy.value = true;
  scheduleError.value = '';

  let schedule;
  if (scheduleType.value === 'pattern') {
    let daysPattern;
    if (days.value.length === 7) daysPattern = '*';
    else daysPattern = days.value;

    let hoursPattern;
    if (hours.value.length === 24) hoursPattern = '*';
    else hoursPattern = hours.value;

    schedule = `00 00 ${hoursPattern} * * ${daysPattern}`;
  } else {
    schedule = 'never';
  }

  const [error] = await backupSitesModel.setSchedule(site.value.id, schedule);
  if (error) {
    scheduleBusy.value = false;
    scheduleError.value = requestError('Could not set schedule', error);
    scheduleSaveIndicator.value.error();
    return console.error(error);
  }

  originalScheduleType.value = scheduleType.value;
  originalDays.value = [...days.value];
  originalHours.value = [...hours.value];
  site.value.schedule = schedule;

  scheduleSaveIndicator.value.success();
  scheduleError.value = '';
  scheduleBusy.value = false;
  scheduleDialog.value.close();
}

async function onRetentionChange() {
  const selectedRetention = BackupSitesModel.backupRetentions.find(function (x) { return x.name === configureRetention.value; });
  if (!selectedRetention || selectedRetention.name === originalConfigureRetention.value) return;

  retentionBusy.value = true;

  const [error] = await backupSitesModel.setRetention(site.value.id, selectedRetention.id);
  if (error) {
    retentionBusy.value = false;
    configureRetention.value = originalConfigureRetention.value;
    retentionSaveIndicator.value.error();
    return console.error(error);
  }

  originalConfigureRetention.value = configureRetention.value;
  site.value.retention = selectedRetention.id;

  retentionSaveIndicator.value.success();
  retentionBusy.value = false;
}

async function getMemory() {
  const [error, result] = await systemModel.memory();
  if (error) return console.error(error);
  maxMemoryLimit.value = Math.ceil(result.memory / (1024 * 1024 * 1024)) * 1024 * 1024 * 1024;
}

function backToList() {
  router.push('/settings/backups');
}

async function onRemoveSite() {
  const yes = await inputDialog.value.confirm({
    title: 'Remove backup site',
    message: `Are you sure you want to remove <b>${site.value.name}</b>?`,
    confirmLabel: 'Remove',
    confirmStyle: 'danger',
    rejectLabel: 'Cancel',
    rejectStyle: 'secondary',
  });

  if (!yes) return;

  const [error] = await backupSitesModel.del(site.value.id);
  if (error) {
    notify({ type: 'danger', text: error.body?.message || 'Failed to remove backup site' });
    return console.error(error);
  }

  backToList();
}

async function onRemount() {
  site.value.status.busy = true;

  const [error] = await backupSitesModel.remount(site.value.id);
  if (error) {
    site.value.status.busy = false;
    notify({ type: 'danger', text: requestError(`Could not remount backup site ${site.value.name}`, error) });
    return;
  }

  const [statusError, status] = await backupSitesModel.status(site.value.id);
  if (statusError) {
    site.value.status.busy = false;
    notify({ type: 'danger', text: requestError(`Could not refresh status for backup site ${site.value.name}`, statusError) });
    return;
  }

  site.value.status.state = status.state === 'active' ? 'success' : 'danger';
  site.value.status.message = status.message;
  site.value.status.busy = false;
}

async function onStartBackup() {
  const [error, result] = await backupSitesModel.createBackup(site.value.id);
  if (error) {
    if (error.status === 409) {
      if (error.body.message.indexOf('full_backup') !== -1) notify({ text: 'Backup already in progress. Please retry later.', type: 'danger' });
      else notify({ text: 'App task is currently in progress. Please retry later.', type: 'danger' });
    }

    return console.error(error);
  }

  const [taskError, task] = await tasksModel.get(result);
  if (taskError) return console.error(taskError);

  site.value.task = task;
  site.value.taskType = 'backup';

  scheduleWaitForSiteTask();
}

function scheduleWaitForSiteTask() {
  clearTimeout(taskPollTimer);
  taskPollTimer = setTimeout(waitForSiteTask, 2000);
}

async function waitForSiteTask() {
  const [error, result] = await tasksModel.get(site.value.task.id);
  site.value.progress = result.percent;
  if (error) {
    console.error(error);
    scheduleWaitForSiteTask();
  } else if (result.active) {
    site.value.task = result;
    scheduleWaitForSiteTask();
  } else {
    site.value.task = null;
    site.value.taskType = null;
    refreshTaskForSite(); // rebuild last-run info and logs menu after a backup completes
  }
}

async function onCancelTask(taskId) {
  const [error] = await tasksModel.stop(taskId);
  if (error) console.error('Failed to cancel task:', error);
}

async function refreshStatusForSite() {
  const [error, status] = await backupSitesModel.status(site.value.id);
  if (error) {
    notify({ type: 'danger', text: requestError(`Could not refresh status for backup site ${site.value.name}`, error) });
    return;
  }

  site.value.status.state = status.state === 'active' ? 'success' : 'danger';
  site.value.status.message = status.message;
  site.value.status.busy = false;
}

async function refreshTaskForSite() {
  const [backupError, backupTasks] = await tasksModel.getByType(TASK_TYPES.TASK_FULL_BACKUP_PREFIX + site.value.id);
  if (backupError) {
    notify({ type: 'danger', text: requestError(`Could not refresh backup tasks for ${site.value.name}`, backupError) });
  } else if (backupTasks[0]) {
    site.value.backupTask = backupTasks[0];
  }

  backupLogsMenu.value = (backupTasks || []).slice(0, 10).map(t => {
    return {
      icon: 'fa-solid ' + ((!t.active && t.success) ? 'status-active fa-check-circle' : (t.active ? 'fa-circle-notch fa-spin' : 'status-error fa-times-circle')),
      label: prettyLongDate(t.ts),
      action: () => { window.open(`${dashboardUrl.value}/logs.html?taskId=${t.id}`); }
    };
  });

  const activeBackup = backupTasks?.find(t => t.active);

  if (activeBackup) {
    site.value.task = activeBackup;
    site.value.taskType = 'backup';
    scheduleWaitForSiteTask();
  } else {
    site.value.task = null;
    site.value.taskType = null;
  }

  site.value.taskLoaded = true;
}

onMounted(async function () {
  if (!profile.value.isAtLeastAdmin) return router.replace('/');

  const [error, result] = await backupSitesModel.get(route.params.id);
  if (error) {
    console.error(error);
    backToList();
    return;
  }

  site.value = result;

  site.value.status = { busy: true, state: '', message: '' };
  site.value.task = null;
  site.value.taskType = null;
  site.value.backupTask = null;
  site.value.taskLoaded = false;
  refreshStatusForSite();
  refreshTaskForSite();

  name.value = result.name || '';

  memoryLimit.value = result.limits ? (result.limits.memoryLimit || minMemoryLimit.value) : minMemoryLimit.value;
  originalMemoryLimit.value = memoryLimit.value;
  uploadPartSize.value = result.limits ? (result.limits.uploadPartSize || 50 * 1024 * 1024) : 50 * 1024 * 1024;
  originalUploadPartSize.value = uploadPartSize.value;
  syncConcurrency.value = result.limits ? (result.limits.syncConcurrency || 10) : 10;
  originalSyncConcurrency.value = syncConcurrency.value;
  downloadConcurrency.value = result.limits ? (result.limits.downloadConcurrency || 10) : 10;
  originalDownloadConcurrency.value = downloadConcurrency.value;
  copyConcurrency.value = result.limits ? (result.limits.copyConcurrency || 10) : 10;
  originalCopyConcurrency.value = copyConcurrency.value;

  if (s3like(result.provider)) {
    accessKeyId.value = result.config?.accessKeyId;
    originalAccessKeyId.value = result.config?.accessKeyId;
    secretAccessKey.value = null;
  } else if (result.provider === 'cifs') {
    mountOptionsUsername.value = result.config?.mountOptions?.username;
    originalMountOptionsUsername.value = mountOptionsUsername.value;
    mountOptionsPassword.value = null;
  } else if (result.provider === 'sshfs') {
    mountOptionsUser.value = result.config?.mountOptions?.user;
    originalMountOptionsUser.value = mountOptionsUser.value;
    mountOptionsPrivateKey.value = null;
  }

  if ((result.provider === 'filesystem' || mountlike(result.provider)) && result.format === 'rsync') {
    useHardlinks.value = result.config ? !result.config.noHardlinks : true;
    originalUseHardlinks.value = useHardlinks.value;
  }

  if ((result.provider === 'mountpoint' || result.provider === 'cifs') && result.format === 'rsync') {
    preserveAttributes.value = !!(result.config && result.config.preserveAttributes);
    originalPreserveAttributes.value = preserveAttributes.value;
  }

  if (result.provider === 'mountpoint' && result.format === 'rsync') {
    chown.value = !!(result.config && result.config.chown);
    originalChown.value = chown.value;
  }

  if (result.schedule === 'never') {
    scheduleType.value = 'never';
    originalScheduleType.value = 'never';
  } else {
    scheduleType.value = 'pattern';
    originalScheduleType.value = 'pattern';
    const parsed = parseSchedule(result.schedule);
    days.value = parsed.days;
    hours.value = parsed.hours;
    originalDays.value = [...parsed.days];
    originalHours.value = [...parsed.hours];
  }

  const currentRetentionString = JSON.stringify(result.retention);
  const selectedRetention = BackupSitesModel.backupRetentions.find(function (x) { return JSON.stringify(x.id) === currentRetentionString; });
  configureRetention.value = selectedRetention ? selectedRetention.name : BackupSitesModel.backupRetentions[0].name;
  originalConfigureRetention.value = configureRetention.value;

  await getMemory();

  busy.value = false;
});

onUnmounted(() => {
  clearTimeout(taskPollTimer);
});

</script>

<template>
  <div class="backup-site-view">
    <InputDialog ref="inputDialog" />
    <Dialog ref="configDialog"
      title="Edit storage"
      confirm-label="Save"
      :confirm-busy="configBusy"
      :confirm-active="isConfigDirty && !configBusy"
      reject-style="secondary"
      reject-label="Cancel"
      :reject-active="!configBusy"
      @confirm="saveConfig()"
    >
      <form @submit.prevent="saveConfig()" autocomplete="off">
        <fieldset :disabled="configBusy">
          <input style="display: none;" type="submit"/>

          <div class="error-label" v-if="configError.generic" style="margin-bottom: 10px;">{{ configError.generic }}</div>

          <FormGroup v-if="site.provider === 'sshfs'">
            <label>User</label>
            <TextInput v-model="mountOptionsUser" required />
          </FormGroup>

          <FormGroup v-if="site.provider === 'sshfs'">
            <label>Private Key</label>
            <MaskedInput :multiline="true" v-model="mountOptionsPrivateKey" required/>
          </FormGroup>

          <FormGroup v-if="site.provider === 'cifs'">
            <label>Username</label>
            <TextInput v-model="mountOptionsUsername" required />
          </FormGroup>

          <FormGroup v-if="site.provider === 'cifs'">
            <label>Password</label>
            <MaskedInput v-model="mountOptionsPassword" required />
          </FormGroup>

          <Checkbox v-if="(site.provider === 'filesystem' || mountlike(site.provider)) && site.format === 'rsync'" v-model="useHardlinks" label="Use hardlinks for copy operations"/>
          <Checkbox v-if="(site.provider === 'mountpoint' || site.provider === 'cifs') && site.format === 'rsync'" v-model="preserveAttributes" label="Preserve file attributes during backup"/>
          <Checkbox v-if="site.provider === 'mountpoint' && site.format === 'rsync'" v-model="chown" label="Change ownership to backup user"/>

          <FormGroup v-if="s3like(site.provider)">
            <label>S3 Access Key ID</label>
            <TextInput v-model="accessKeyId" required />
          </FormGroup>

          <FormGroup v-if="s3like(site.provider)">
            <label>S3 Secret Access Key</label>
            <MaskedInput v-model="secretAccessKey" required />
          </FormGroup>
        </fieldset>
      </form>
    </Dialog>
    <Dialog ref="scheduleDialog"
      title="Edit schedule"
      confirm-label="Save"
      :confirm-busy="scheduleBusy"
      :confirm-active="isScheduleValid && isScheduleDirty && !scheduleBusy"
      reject-style="secondary"
      reject-label="Cancel"
      :reject-active="!scheduleBusy"
      @confirm="saveSchedule()"
    >
      <form @submit.prevent="saveSchedule()" autocomplete="off">
        <fieldset :disabled="scheduleBusy">
          <input style="display: none;" type="submit"/>

          <div class="error-label" v-show="scheduleError" style="margin-bottom: 10px;">{{ scheduleError }}</div>

          <FormGroup>
            <Radiobutton v-model="scheduleType" value="never" label="Never (disable automatic backups)"/>
            <Radiobutton v-model="scheduleType" value="pattern" label="Schedule"/>
            <div v-if="scheduleType === 'pattern'" style="display: flex; align-items: center; gap: 10px; margin: 10px">
              <div>Days: <MultiSelect v-model="days" :options="cronDays" option-key="id" option-label="name"></MultiSelect></div>
              <div>Hours: <MultiSelect v-model="hours" :options="cronHours" option-key="id" option-label="name"></MultiSelect></div>
              <div class="text-small text-danger" v-show="scheduleType === 'pattern' && !(hours.length !== 0 && days.length !== 0)">Select at least one day and one hour</div>
            </div>
          </FormGroup>
        </fieldset>
      </form>
    </Dialog>
    <ProgressBar mode="indeterminate" v-if="busy" :show-label="false" :slim="true" :show-track="false" />

    <template v-else>
      <Section>
        <template #header-title>
          <span class="backup-site-title">
            <Button tool plain icon="fa-solid fa-arrow-left" @click="backToList" />
            <span>{{ site.name }}</span>
          </span>
        </template>
        <template #header-buttons>
          <div class="action-buttons">
            <Button v-if="site.provider === 'sshfs' || site.provider === 'cifs' || site.provider === 'nfs' || site.provider === 'mountpoint'" tool @click="onRemount()">Remount</Button>
            <Button outline danger tool @click="onRemoveSite()">Remove</Button>
          </div>
        </template>

        <SettingsItem>
          <EditableField label="Name" :saving="savingName" :value="name" required @save="onNameSave" :maxlength="64"/>
          <template #bottom>
            <div class="error-label" v-if="nameError">{{ nameError }}</div>
          </template>
        </SettingsItem>

        <SettingsItem>
          <FormGroup style="max-width: none; width: 100%;">
            <label>Back up now</label>
            <template v-if="site.task?.active && site.taskType === 'backup'">
              <div style="margin-top: 8px; width: 100%;">
                <ProgressBar :busy="true" :show-label="false" :value="site.task.percent" :mode="site.task.percent <= 0 ? 'indeterminate' : null" />
              </div>
              <div style="display: flex; align-items: center; gap: 10px; margin-top: 4px;">
                <span style="text-overflow: ellipsis; white-space: nowrap; overflow: hidden; font-size: 14px;">{{ site.task.percent }}% {{ site.task.message }}</span>
                <Button danger plain tool icon="fa-solid fa-xmark" @click="onCancelTask(site.task.id)"></Button>
              </div>
            </template>
            <div v-else-if="!site.taskLoaded" class="text-small text-muted">
              Last run: ...
            </div>
            <div v-else-if="!site.backupTask" class="text-small text-muted">
              Last run: Never
            </div>
            <div v-else-if="site.backupTask.success" class="text-small text-muted">
              Last run: {{ prettyLongDate(site.backupTask.ts) }}
            </div>
            <div v-else-if="site.backupTask.error" class="text-small text-muted">
              Last run: {{ prettyLongDate(site.backupTask.ts) }}
              <div style="margin-top: 5px">
                <a :href="`${dashboardUrl}/logs.html?taskId=${site.backupTask.id}`" target="_blank">
                  <span class="error-label">
                    {{ site.backupTask.error.message }}
                    <Button small plain tool>Logs</Button>
                  </span>
                </a>
              </div>
            </div>
          </FormGroup>
          <div style="display: flex; align-items: center; gap: 6px">
            <Button tool plain secondary :menu="backupLogsMenu" :disabled="!backupLogsMenu.length">Logs</Button>
            <Button v-if="!site.task?.active" plain tool @click="onStartBackup()">Back up</Button>
          </div>
        </SettingsItem>

        <SettingsItem>
          <FormGroup>
            <label>Provider</label>
            <div>{{ site.provider }} ({{ site.format }})</div>
          </FormGroup>
          <Button plain tool @click="openConfigDialog()">Edit</Button>
        </SettingsItem>

        <SettingsItem>
          <FormGroup>
            <label>Memory limit: <b>{{ prettyBinarySize(editingLimits.memoryLimit ? draftLimits.memoryLimit : memoryLimit, '1024 MB') }}</b></label>
            <div class="text-small text-muted">Maximum amount of memory used during backup</div>
            <input v-if="editingLimits.memoryLimit" type="range" v-model="draftLimits.memoryLimit" :step="256*1024*1024" :min="minMemoryLimit" :max="maxMemoryLimit" :disabled="limitsBusy" />
            <div class="error-label" v-if="limitsError.memoryLimit">{{ limitsError.memoryLimit }}</div>
          </FormGroup>
          <div v-if="editingLimits.memoryLimit" class="limit-actions">
            <Button primary :loading="limitsBusy" :disabled="!isLimitDirty('memoryLimit')" @click="saveLimit('memoryLimit')">Save</Button>
            <Button plain secondary :disabled="limitsBusy" @click="cancelLimitEdit('memoryLimit')">Cancel</Button>
          </div>
          <Button v-else plain tool @click="startLimitEdit('memoryLimit')">Edit</Button>
        </SettingsItem>

        <SettingsItem v-if="s3like(site.provider)">
          <FormGroup>
            <label>Upload part size: <b>{{ prettyBinarySize(editingLimits.uploadPartSize ? draftLimits.uploadPartSize : uploadPartSize, 'Default (50 MiB)') }}</b></label>
            <div class="text-small text-muted">Multipart upload part size</div>
            <input v-if="editingLimits.uploadPartSize" type="range" v-model="draftLimits.uploadPartSize" list="uploadPartSizeTicks" :step="1024*1024" :min="10*1024*1024" :max="1024*1024*1024" :disabled="limitsBusy" />
            <datalist id="uploadPartSizeTicks">
              <option :value="1024*1024*10"></option>
              <option :value="1024*1024*64"></option>
              <option :value="1024*1024*128"></option>
              <option :value="1024*1024*256"></option>
              <option :value="1024*1024*512"></option>
              <option :value="1024*1024*1024"></option>
            </datalist>
            <div class="error-label" v-if="limitsError.uploadPartSize">{{ limitsError.uploadPartSize }}</div>
          </FormGroup>
          <div v-if="editingLimits.uploadPartSize" class="limit-actions">
            <Button primary :loading="limitsBusy" :disabled="!isLimitDirty('uploadPartSize')" @click="saveLimit('uploadPartSize')">Save</Button>
            <Button plain secondary :disabled="limitsBusy" @click="cancelLimitEdit('uploadPartSize')">Cancel</Button>
          </div>
          <Button v-else plain tool @click="startLimitEdit('uploadPartSize')">Edit</Button>
        </SettingsItem>

        <SettingsItem v-if="site.format === 'rsync'">
          <FormGroup>
            <label>Upload concurrency: <b>{{ editingLimits.syncConcurrency ? draftLimits.syncConcurrency : syncConcurrency }}</b></label>
            <div class="text-small text-muted">Number of rsync upload threads</div>
            <input v-if="editingLimits.syncConcurrency" type="range" v-model="draftLimits.syncConcurrency" step="10" min="10" max="200" :disabled="limitsBusy" />
            <div class="error-label" v-if="limitsError.syncConcurrency">{{ limitsError.syncConcurrency }}</div>
          </FormGroup>
          <div v-if="editingLimits.syncConcurrency" class="limit-actions">
            <Button primary :loading="limitsBusy" :disabled="!isLimitDirty('syncConcurrency')" @click="saveLimit('syncConcurrency')">Save</Button>
            <Button plain secondary :disabled="limitsBusy" @click="cancelLimitEdit('syncConcurrency')">Cancel</Button>
          </div>
          <Button v-else plain tool @click="startLimitEdit('syncConcurrency')">Edit</Button>
        </SettingsItem>

        <SettingsItem v-if="site.format === 'rsync' && s3like(site.provider)">
          <FormGroup>
            <label>Download concurrency: <b>{{ editingLimits.downloadConcurrency ? draftLimits.downloadConcurrency : downloadConcurrency }}</b></label>
            <div class="text-small text-muted">Number of download threads</div>
            <input v-if="editingLimits.downloadConcurrency" type="range" v-model="draftLimits.downloadConcurrency" step="10" min="10" max="200" :disabled="limitsBusy" />
            <div class="error-label" v-if="limitsError.downloadConcurrency">{{ limitsError.downloadConcurrency }}</div>
          </FormGroup>
          <div v-if="editingLimits.downloadConcurrency" class="limit-actions">
            <Button primary :loading="limitsBusy" :disabled="!isLimitDirty('downloadConcurrency')" @click="saveLimit('downloadConcurrency')">Save</Button>
            <Button plain secondary :disabled="limitsBusy" @click="cancelLimitEdit('downloadConcurrency')">Cancel</Button>
          </div>
          <Button v-else plain tool @click="startLimitEdit('downloadConcurrency')">Edit</Button>
        </SettingsItem>

        <SettingsItem v-if="site.format === 'rsync' && s3like(site.provider)">
          <FormGroup>
            <label>Copy concurrency: <b>{{ editingLimits.copyConcurrency ? draftLimits.copyConcurrency : copyConcurrency }}</b></label>
            <div class="text-small text-muted">Number of copy threads</div>
            <input v-if="editingLimits.copyConcurrency" type="range" v-model="draftLimits.copyConcurrency" step="10" min="10" max="500" :disabled="limitsBusy" />
            <div class="error-label" v-if="limitsError.copyConcurrency">{{ limitsError.copyConcurrency }}</div>
          </FormGroup>
          <div v-if="editingLimits.copyConcurrency" class="limit-actions">
            <Button primary :loading="limitsBusy" :disabled="!isLimitDirty('copyConcurrency')" @click="saveLimit('copyConcurrency')">Save</Button>
            <Button plain secondary :disabled="limitsBusy" @click="cancelLimitEdit('copyConcurrency')">Cancel</Button>
          </div>
          <Button v-else plain tool @click="startLimitEdit('copyConcurrency')">Edit</Button>
        </SettingsItem>

        <SettingsItem>
          <FormGroup>
            <label>Schedule</label>
            <div>{{ prettySchedule(site.schedule) }}</div>
          </FormGroup>
          <SaveIndicator ref="scheduleSaveIndicator">
            <Button plain tool @click="openScheduleDialog()">Edit</Button>
          </SaveIndicator>
        </SettingsItem>

        <SettingsItem>
          <FormGroup>
            <label>Retention Policy</label>
            <div class="text-small text-muted">For how long backups will be kept</div>
          </FormGroup>
          <SaveIndicator ref="retentionSaveIndicator">
            <SingleSelect v-model="configureRetention" :options="BackupSitesModel.backupRetentions" option-key="name" option-label="name" :disabled="retentionBusy" @select="onRetentionChange" />
          </SaveIndicator>
        </SettingsItem>
      </Section>
    </template>
  </div>
</template>

<style scoped>

.backup-site-view {
  max-width: 720px;
  width: 100%;
  margin: 0 auto;
  padding: var(--header-offset) 24px 48px;
  box-sizing: border-box;
}

.backup-site-title {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.action-buttons {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}

.limit-actions {
  display: flex;
  gap: 6px;
  align-items: center;
}

</style>
