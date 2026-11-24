<script setup>
import { ref, onMounted, useTemplateRef, inject } from 'vue';
import { useRouter } from 'vue-router';
import { useNotify, Button, ProgressBar, ListItem, InputDialog } from '@cloudron/pankow';
import Section from '../components/Section.vue';
import { get, post, del } from '../api.js';

const { notify } = useNotify();
const router = useRouter();
const profile = inject('profile');

const busy = ref(true);
const groups = ref([]);
const users = ref([]);
const inputDialog = useTemplateRef('inputDialog');

function memberNames(group) {
  const names = group.userIds.map(id => users.value.find(u => u.id === id)?.username).filter(Boolean);
  return names.length ? names.join(', ') : 'No members';
}

async function refresh() {
  const [ groupsResult, usersResult ] = await Promise.all([ get('/api/admin/groups'), get('/api/admin/users') ]);
  if (!groupsResult.ok) return notify({ type: 'danger', text: groupsResult.message || 'Could not load groups' });
  groups.value = groupsResult.body.groups;
  users.value = usersResult.ok ? usersResult.body.users : [];
}

async function onAdd() {
  const name = await inputDialog.value.prompt({ title: 'Add group', message: 'Name (letters, numbers, dot and -)', confirmLabel: 'Add', rejectLabel: 'Cancel', rejectStyle: 'secondary', required: true });
  if (!name) return;
  const result = await post('/api/admin/groups', { name });
  if (!result.ok) return notify({ type: 'danger', text: result.message || 'Could not add group' });
  await refresh();
}

async function onRename(group) {
  const name = await inputDialog.value.prompt({ title: 'Rename group', message: 'Name', value: group.name, confirmLabel: 'Save', rejectLabel: 'Cancel', rejectStyle: 'secondary', required: true });
  if (!name || name === group.name) return;
  const result = await post(`/api/admin/groups/${group.id}`, { name });
  if (!result.ok) return notify({ type: 'danger', text: result.message || 'Could not rename group' });
  await refresh();
}

async function onRemove(group) {
  const yes = await inputDialog.value.confirm({ title: 'Delete group', message: `Delete the group <b>${group.name}</b>?`, confirmStyle: 'danger', confirmLabel: 'Delete', rejectLabel: 'Cancel', rejectStyle: 'secondary' });
  if (!yes) return;
  const result = await del(`/api/admin/groups/${group.id}`);
  if (!result.ok) return notify({ type: 'danger', text: result.message || 'Could not delete group' });
  await refresh();
}

function actions(group) {
  return [
    { icon: 'fa-solid fa-pen', label: 'Rename', action: () => onRename(group) },
    { icon: 'fa-solid fa-trash-alt', label: 'Delete', quickAction: true, action: () => onRemove(group) },
  ];
}

onMounted(async function () {
  if (!profile.value.isAtLeastAdmin) return router.replace('/');
  await refresh();
  busy.value = false;
});
</script>

<template>
  <div class="settings-page">
    <InputDialog ref="inputDialog" />
    <Section>
      <template #header-title>
        <span class="settings-page-title">
          <Button tool plain icon="fa-solid fa-arrow-left" :href="'#/settings'" />
          <span>Groups</span>
        </span>
      </template>
      <template #header-buttons>
        <Button @click="onAdd()">Add group</Button>
      </template>

      <ProgressBar v-if="busy" mode="indeterminate" :show-label="false" :slim="true" :show-track="false" />
      <div v-else-if="groups.length === 0" class="text-muted">No groups yet. Members are set on each user.</div>
      <div v-else class="settings-list">
        <ListItem v-for="group in groups" :key="group.id" :actions="actions(group)">
          <template #label>{{ group.name }}</template>
          <template #subtext>{{ memberNames(group) }}</template>
        </ListItem>
      </div>
    </Section>
  </div>
</template>
