<script setup>
import { ref, computed, onMounted, useTemplateRef, inject } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useNotify, Button, ProgressBar, FormGroup, Switch, InputDialog, SettingsItem, CheckBox } from '@cloudron/pankow';
import Section from '../components/Section.vue';
import EditableField from '../components/EditableField.vue';
import { get, post, del } from '../api.js';

const { notify } = useNotify();
const route = useRoute();
const router = useRouter();
const profile = inject('profile');

const busy = ref(true);
const user = ref({});
const groups = ref([]);
const isAdmin = ref(false);
const saving = ref({ username: false, displayName: false, email: false, fallbackEmail: false });
const inputDialog = useTemplateRef('inputDialog');

const title = computed(() => user.value.displayName || user.value.username || user.value.email);
const isSelf = computed(() => user.value.id === profile.value.id);
const isOwner = computed(() => user.value.role === 'owner');

async function refresh() {
  const [ userResult, groupsResult ] = await Promise.all([ get(`/api/admin/users/${route.params.id}`), get('/api/admin/groups') ]);
  if (!userResult.ok) {
    notify({ type: 'danger', text: userResult.message || 'Could not load user' });
    return false;
  }
  user.value = userResult.body;
  isAdmin.value = user.value.role !== 'user';
  groups.value = (groupsResult.ok ? groupsResult.body.groups : []).map(g => ({ ...g, member: user.value.groupIds.includes(g.id) }));
  return true;
}

async function update(data, what) {
  const result = await post(`/api/admin/users/${user.value.id}`, data);
  if (!result.ok) {
    notify({ type: 'danger', text: `Could not set ${what}: ${result.message}` });
    return false;
  }
  user.value = result.body;
  isAdmin.value = user.value.role !== 'user';
  return true;
}

async function onFieldSave(field, value) {
  saving.value[field] = true;
  await update({ [field]: value }, field);
  saving.value[field] = false;
}

async function onToggleAdmin(value) {
  if (!await update({ role: value ? 'admin' : 'user' }, 'role')) isAdmin.value = !value;
}

async function onToggleActive() {
  await update({ active: !user.value.active }, 'status');
}

async function onToggleGroup(group, value) {
  group.member = value;
  const groupIds = groups.value.filter(g => g.member).map(g => g.id);
  const result = await post(`/api/admin/users/${user.value.id}/groups`, { groupIds });
  if (!result.ok) {
    group.member = !group.member;
    notify({ type: 'danger', text: result.message || 'Could not set groups' });
  }
}

async function onSetPassword() {
  const password = await inputDialog.value.prompt({
    title: 'Set password',
    message: `New password for ${user.value.username}. This ends all their sessions.`,
    type: 'password',
    confirmLabel: 'Set password',
    rejectLabel: 'Cancel',
    rejectStyle: 'secondary'
  });
  if (!password) return;

  const result = await post(`/api/admin/users/${user.value.id}/password`, { password });
  if (!result.ok) return notify({ type: 'danger', text: result.message || 'Could not set password' });
  notify({ type: 'success', text: 'Password set' });
}

async function onDisableTotp() {
  const result = await post(`/api/admin/users/${user.value.id}/totp_disable`, {});
  if (!result.ok) return notify({ type: 'danger', text: result.message || 'Could not disable 2FA' });
  user.value.totpEnabled = false;
}

async function onRemove() {
  const yes = await inputDialog.value.confirm({
    title: 'Delete user',
    message: `Are you sure you want to remove <b>${user.value.username}</b>?`,
    confirmStyle: 'danger',
    confirmLabel: 'Delete',
    rejectLabel: 'Cancel',
    rejectStyle: 'secondary'
  });
  if (!yes) return;

  const result = await del(`/api/admin/users/${user.value.id}`);
  if (!result.ok) return notify({ type: 'danger', text: result.message || 'Could not remove user' });
  router.push('/settings/users');
}

onMounted(async function () {
  if (!profile.value.isAtLeastAdmin) return router.replace('/');
  if (!await refresh()) return router.push('/settings/users');
  busy.value = false;
});
</script>

<template>
  <div class="settings-page">
    <InputDialog ref="inputDialog" />

    <Section>
      <template #header-title>
        <span class="settings-page-title">
          <Button tool plain icon="fa-solid fa-arrow-left" :href="'#/settings/users'" />
          <span>{{ title }}</span>
        </span>
      </template>
      <template #header-buttons>
        <div v-if="!busy && !isSelf" class="action-buttons">
          <Button tool outline secondary @click="onSetPassword">Set password</Button>
          <Button tool outline secondary @click="onToggleActive">{{ user.active ? 'Disable' : 'Enable' }}</Button>
          <Button tool outline danger @click="onRemove">Remove</Button>
        </div>
      </template>

      <ProgressBar v-if="busy" mode="indeterminate" :show-label="false" :slim="true" :show-track="false" />

      <template v-else>
        <div v-if="!user.active" class="text-danger" style="margin-bottom: 10px">This user is disabled.</div>

        <SettingsItem>
          <EditableField label="Username" :value="user.username || ''" :saving="saving.username" required @save="onFieldSave('username', $event)" />
        </SettingsItem>
        <SettingsItem>
          <EditableField label="Display name" :value="user.displayName || ''" :saving="saving.displayName" @save="onFieldSave('displayName', $event)" />
        </SettingsItem>
        <SettingsItem>
          <EditableField label="Primary email" :value="user.email || ''" :saving="saving.email" required @save="onFieldSave('email', $event)" />
        </SettingsItem>
        <SettingsItem>
          <EditableField label="Recovery email" :value="user.fallbackEmail || ''" :saving="saving.fallbackEmail" @save="onFieldSave('fallbackEmail', $event)" />
        </SettingsItem>
        <SettingsItem>
          <FormGroup>
            <label>Admin</label>
            <div class="text-muted">{{ isOwner ? 'Owner of the workspace' : 'Can manage users, apps and the domain' }}</div>
          </FormGroup>
          <Switch v-model="isAdmin" :disabled="isSelf || isOwner" @change="onToggleAdmin" />
        </SettingsItem>
        <SettingsItem v-if="user.totpEnabled">
          <FormGroup>
            <label>Two-factor authentication</label>
            <div class="text-muted">Enabled</div>
          </FormGroup>
          <Button tool outline secondary :disabled="isSelf" @click="onDisableTotp">Disable</Button>
        </SettingsItem>
      </template>
    </Section>

    <Section v-if="!busy" title="Groups">
      <div v-if="groups.length === 0" class="text-muted">No groups yet. Create them under <a href="#/settings/groups">Groups</a>.</div>
      <div v-for="group in groups" :key="group.id">
        <CheckBox :model-value="group.member" :label="group.name" @update:model-value="value => onToggleGroup(group, value)" />
      </div>
    </Section>
  </div>
</template>

<style scoped>
.action-buttons {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
</style>
