<script setup>

import { ref, onMounted, inject } from 'vue';
import { useRouter } from 'vue-router';
import { useNotify, Button, ProgressBar, ListItem, Icon } from '@cloudron/pankow';
const { notify } = useNotify();
import Section from '../components/Section.vue';
import BackupSitesModel from '../models/BackupSitesModel.js';
import { prettySchedule, requestError } from '../utils.js';

const router = useRouter();
const profile = inject('profile');
const backupSitesModel = BackupSitesModel.create();

const busy = ref(true);
const sites = ref([]);

function prettyBackupRetention(retention) {
  function stableStringify(obj) { return JSON.stringify(obj, Object.keys(obj).sort()); }
  const tmp = BackupSitesModel.backupRetentions.find(function (p) { return stableStringify(p.id) === stableStringify(retention); });
  return tmp ? tmp.name : '';
}

function sortSites(list) {
  return list.slice().sort((a, b) => a.name.localeCompare(b.name));
}

async function refreshSites() {
  const [error, result] = await backupSitesModel.list();
  if (error) {
    notify({ type: 'danger', text: requestError('Could not load backup sites', error) });
    return;
  }

  sites.value = sortSites(result);
}

function onAdd() {
  router.push('/settings/backups/add');
}

onMounted(async function () {
  if (!profile.value.isAtLeastAdmin) return router.replace('/');

  await refreshSites();
  busy.value = false;
});

</script>

<template>
  <div class="backup-sites-view">
    <Section>
      <template #header-title>
        <span class="backup-sites-title">
          <Button tool plain icon="fa-solid fa-arrow-left" :href="'#/settings'" />
          <span>Backups</span>
        </span>
      </template>
      <template #header-buttons>
        <Button @click="onAdd()">Add backup site</Button>
      </template>

      <ProgressBar v-if="busy" mode="indeterminate" :show-label="false" :slim="true" :show-track="false" />
      <div v-else-if="sites.length === 0" class="backup-sites-placeholder">No backup sites yet</div>
      <div v-else class="backup-sites-list">
        <ListItem
          v-for="site in sites"
          :key="site.id"
          :href="`#/settings/backups/${site.id}`"
        >
          <template #left>
            <Icon v-if="site.encrypted" icon="fa-solid fa-lock" class="backup-site-icon" />
            <Icon v-else icon="fa-solid fa-database" class="backup-site-icon" />
          </template>
          <template #label>
            <span>{{ site.name }}</span>
          </template>
          <template #subtext>
            <span>{{ site.provider }} ({{ site.format }})</span>
            <span class="text-muted"> · {{ prettySchedule(site.schedule) }}</span>
            <span class="text-muted"> · {{ prettyBackupRetention(site.retention) }}</span>
          </template>
        </ListItem>
      </div>
    </Section>
  </div>
</template>

<style scoped>

.backup-sites-view {
  max-width: 720px;
  width: 100%;
  margin: 0 auto;
  padding: var(--header-offset) 24px 48px;
  box-sizing: border-box;
}

.backup-sites-placeholder {
  text-align: center;
  margin-top: 80px;
}

.backup-sites-title {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.backup-sites-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.backup-site-icon {
  font-size: 28px;
  color: var(--pankow-color-text-secondary);
}

</style>
