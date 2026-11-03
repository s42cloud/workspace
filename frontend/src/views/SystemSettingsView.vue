<script setup>

import { ref, onMounted, useTemplateRef, inject } from 'vue';
import { useRouter } from 'vue-router';
import { useNotify, Button, InputDialog, SettingsItem, SingleSelect, SaveIndicator } from '@cloudron/pankow';
const { notify } = useNotify();
import { prettyDecimalSize } from '@cloudron/pankow/utils';
import moment from 'moment-timezone';
import Section from '../components/Section.vue';
import CloudronModel from '../models/CloudronModel.js';
import SystemModel from '../models/SystemModel.js';
import DashboardModel from '../models/DashboardModel.js';
import { requestError } from '../utils.js';

const router = useRouter();
const profile = inject('profile');
const dashboardUrl = inject('dashboardUrl');

const cloudronModel = CloudronModel.create();
const systemModel = SystemModel.create();
const dashboardModel = DashboardModel.create();

// Timezone
const allTimezones = moment.tz.names().map(t => { return { id: t }; });
const timeZone = ref('');
const timezoneSaveIndicator = useTemplateRef('timezoneSaveIndicator');

async function onTimeZoneChange(value) {
  const [error] = await cloudronModel.setTimeZone(value);
  if (error) {
    timezoneSaveIndicator.value.error();
    return console.error(error);
  }

  timezoneSaveIndicator.value.success();
}

// Server info
const config = ref({});
const info = ref({});
const memory = ref({});
const cpus = ref([]);
const uptime = ref('');
const activeSince = ref('');

const inputDialog = useTemplateRef('inputDialog');

async function onReboot() {
  const confirmed = await inputDialog.value.confirm({
    title: 'Reboot server',
    message: 'Are you sure you want to reboot the server?',
    confirmLabel: 'Reboot',
    confirmStyle: 'danger',
    rejectLabel: 'Cancel',
    rejectStyle: 'secondary',
  });

  if (!confirmed) return;

  const [error] = await systemModel.reboot();
  if (error) {
    notify({ type: 'danger', text: requestError('Could not reboot', error) });
    return;
  }

  notify({ type: 'success', text: 'Rebooting…' });
}

onMounted(async function () {
  if (!profile.value.isAtLeastAdmin) return router.replace('/');

  let [error, result] = await cloudronModel.getTimeZone();
  if (error) return console.error(error);
  timeZone.value = result;

  [error, result] = await systemModel.memory();
  if (error) return console.error(error);
  memory.value = result;

  [error, result] = await systemModel.cpus();
  if (error) return console.error(error);
  cpus.value = result;

  [error, result] = await systemModel.info();
  if (error) return console.error(error);
  info.value = result;

  uptime.value = moment.duration(info.value.uptimeSecs, 'seconds').locale(navigator.language).humanize();
  activeSince.value = info.value.activationTime ? moment(info.value.activationTime).fromNow() : 'unknown';

  [error, result] = await dashboardModel.config();
  if (error) return console.error(error);
  config.value = result;
});

</script>

<template>
  <div class="system-settings-view">
    <Section>
      <template #header-title>
        <span class="system-settings-title">
          <Button tool plain icon="fa-solid fa-arrow-left" :href="'#/settings'" />
          <span>System</span>
        </span>
      </template>

      <template #header-buttons>
        <Button tool secondary :href="`${dashboardUrl}/logs.html?id=box`" target="_blank">Logs</Button>
        <Button danger @click="onReboot()">Reboot</Button>
      </template>

      <SettingsItem>
        <div>
          <label>S42 version</label>
          <div>{{ config.version }}</div>
        </div>
      </SettingsItem>
      <SettingsItem>
        <div>
          <label>Ubuntu</label>
          <div>{{ config.ubuntuVersion }} {{ config.kernelVersion }}</div>
        </div>
      </SettingsItem>
      <SettingsItem>
        <div>
          <label>Vendor</label>
          <div>{{ info.sysVendor }}</div>
        </div>
      </SettingsItem>
      <SettingsItem>
        <div>
          <label>Product</label>
          <div>{{ info.productName }}</div>
        </div>
      </SettingsItem>
      <SettingsItem>
        <div>
          <label>CPU</label>
          <div>{{ cpus.length ? `${cpus.length} Core "${cpus[0].model}"` : '' }}</div>
        </div>
      </SettingsItem>
      <SettingsItem>
        <div>
          <label>Memory</label>
          <div>{{ prettyDecimalSize(memory.memory) }} RAM <span v-show="memory.swap">&amp; {{ prettyDecimalSize(memory.swap) }} Swap</span></div>
        </div>
      </SettingsItem>
      <SettingsItem>
        <div>
          <label>Uptime</label>
          <div>{{ uptime }}</div>
        </div>
      </SettingsItem>
      <SettingsItem>
        <div>
          <label>Activated</label>
          <div>{{ activeSince }}</div>
        </div>
      </SettingsItem>

      <SettingsItem wrap>
        <div>
          <label>Timezone</label>
          <div class="text-muted">Select the timezone used by the server.</div>
        </div>
        <SaveIndicator ref="timezoneSaveIndicator">
          <SingleSelect style="min-width: 160px" v-model="timeZone" :searchThreshold="10" :options="allTimezones" option-key="id" option-label="id" @select="onTimeZoneChange" />
        </SaveIndicator>
      </SettingsItem>
    </Section>

    <InputDialog ref="inputDialog" />
  </div>
</template>

<style scoped>

.system-settings-view {
  max-width: 720px;
  width: 100%;
  margin: 0 auto;
  padding: var(--header-offset) 24px 48px;
  box-sizing: border-box;
}

.system-settings-title {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

</style>
