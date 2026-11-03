<script setup>

import { ref, onMounted, useTemplateRef, inject } from 'vue';
import { useRouter } from 'vue-router';
import { useNotify, Button, ProgressBar, ListItem, Icon, InputDialog } from '@cloudron/pankow';
const { notify } = useNotify();
import Section from '../components/Section.vue';
import ApplinkDialog from '../components/ApplinkDialog.vue';
import ApplinksModel from '../models/ApplinksModel.js';
import { requestError } from '../utils.js';

const router = useRouter();
const profile = inject('profile');
const applinksModel = ApplinksModel.create();

const busy = ref(true);
const applinks = ref([]);
const applinkDialog = useTemplateRef('applinkDialog');
const inputDialog = useTemplateRef('inputDialog');

function applinkLabel(applink) {
  return applink.label || applink.upstreamUri;
}

function createActionMenu(applink) {
  return [
    { icon: 'fa-solid fa-pen', label: 'Edit', quickAction: true, action: () => onEdit(applink) },
    { icon: 'fa-solid fa-trash-alt', label: 'Remove', quickAction: true, action: () => onRemove(applink) },
  ];
}

async function refreshApplinks() {
  const [error, result] = await applinksModel.list();
  if (error) {
    notify({ type: 'danger', text: requestError('Could not load app links', error) });
    return;
  }

  applinks.value = result.map(function (applink) {
    applink.iconUrl = `/api/v1/applinks/${applink.id}/icon?ts=${applink.ts}`;
    return applink;
  });
}

function onAdd() {
  applinkDialog.value.open();
}

function onEdit(applink) {
  applinkDialog.value.open(applink);
}

async function onRemove(applink) {
  const yes = await inputDialog.value.confirm({
    title: 'Remove app link',
    message: `Remove app link <b>${applinkLabel(applink)}</b>?`,
    confirmStyle: 'danger',
    confirmLabel: 'Remove',
    rejectLabel: 'Cancel',
    rejectStyle: 'secondary'
  });

  if (!yes) return;

  const [error] = await applinksModel.remove(applink.id);
  if (error) {
    notify({ type: 'danger', text: requestError('Could not remove app link', error) });
    return;
  }

  await refreshApplinks();
}

onMounted(async function () {
  if (!profile.value.isAtLeastAdmin) return router.replace('/');

  await refreshApplinks();
  busy.value = false;
});

</script>

<template>
  <div class="applinks-view">
    <InputDialog ref="inputDialog" />
    <ApplinkDialog ref="applinkDialog" @success="refreshApplinks" />

    <Section>
      <template #header-title>
        <span class="applinks-title">
          <Button tool plain icon="fa-solid fa-arrow-left" :href="'#/settings'" />
          <span>App links</span>
        </span>
      </template>
      <template #header-buttons>
        <Button @click="onAdd()">Add app link</Button>
      </template>

      <ProgressBar v-if="busy" mode="indeterminate" :show-label="false" :slim="true" :show-track="false" />
      <div v-else-if="applinks.length === 0" class="applinks-placeholder">No app links yet</div>
      <div v-else class="applinks-list">
        <ListItem
          v-for="applink in applinks"
          :key="applink.id"
          :actions="createActionMenu(applink)"
        >
          <template #left>
            <Icon icon="fa-solid fa-link" class="applink-icon" />
          </template>
          <template #label>
            <span>{{ applinkLabel(applink) }}</span>
          </template>
          <template #subtext>
            <span>{{ applink.upstreamUri }}</span>
            <span v-if="applink.tags && applink.tags.length" class="text-muted"> · {{ applink.tags.join(', ') }}</span>
          </template>
        </ListItem>
      </div>
    </Section>
  </div>
</template>

<style scoped>

.applinks-view {
  max-width: 720px;
  width: 100%;
  margin: 0 auto;
  padding: var(--header-offset) 24px 48px;
  box-sizing: border-box;
}

.applinks-placeholder {
  text-align: center;
  margin-top: 80px;
}

.applinks-title {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.applinks-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.applink-icon {
  font-size: 24px;
  color: var(--pankow-color-text-secondary);
}

</style>
