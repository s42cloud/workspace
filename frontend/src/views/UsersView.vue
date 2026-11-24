<script setup>
import { ref, onMounted, useTemplateRef, inject } from 'vue';
import { useRouter } from 'vue-router';
import { useNotify, Button, ProgressBar, ListItem } from '@cloudron/pankow';
import Section from '../components/Section.vue';
import UserDialog from '../components/UserDialog.vue';
import UserAvatar from '../components/UserAvatar.vue';
import { get } from '../api.js';

const { notify } = useNotify();
const router = useRouter();
const profile = inject('profile');

const busy = ref(true);
const users = ref([]);
const userDialog = useTemplateRef('userDialog');

const ROLE_LABELS = { owner: 'Owner', admin: 'Admin', user: 'User' };

async function refresh() {
  const result = await get('/api/admin/users');
  if (!result.ok) return notify({ type: 'danger', text: result.message || 'Could not load users' });
  users.value = result.body.users;
}

function onUserAdded(userId) {
  router.push(`/settings/users/${userId}`);
}

onMounted(async function () {
  if (!profile.value.isAtLeastAdmin) return router.replace('/');
  await refresh();
  busy.value = false;
});
</script>

<template>
  <div class="settings-page">
    <UserDialog ref="userDialog" @success="onUserAdded" />

    <Section>
      <template #header-title>
        <span class="settings-page-title">
          <Button tool plain icon="fa-solid fa-arrow-left" :href="'#/settings'" />
          <span>Users</span>
        </span>
      </template>
      <template #header-buttons>
        <Button @click="userDialog.open()">Add user</Button>
      </template>

      <ProgressBar v-if="busy" mode="indeterminate" :show-label="false" :slim="true" :show-track="false" />
      <div v-else class="settings-list">
        <ListItem v-for="user in users" :key="user.id" :href="`#/settings/users/${user.id}`">
          <template #left>
            <UserAvatar :name="user.displayName || user.username" :src="user.hasAvatar ? `/api/admin/users/${user.id}/avatar` : ''" :size="36" radius="5px" />
          </template>
          <template #label>
            <span v-if="user.displayName" style="margin-right: 8px">{{ user.displayName }}</span>
            <span class="text-muted">{{ user.username }}</span>
          </template>
          <template #subtext>
            <span>{{ user.email }} · {{ ROLE_LABELS[user.role] || user.role }}</span>
            <span v-if="!user.active" class="text-danger"> · Disabled</span>
          </template>
        </ListItem>
      </div>
    </Section>
  </div>
</template>
