<script setup>

import { ref, onMounted, useTemplateRef, inject } from 'vue';
import { useRouter } from 'vue-router';
import { useNotify, Button, ProgressBar, ListItem } from '@cloudron/pankow';
const { notify } = useNotify();
import { ROLES } from '../constants.js';
import Section from '../components/Section.vue';
import UserDialog from '../components/UserDialog.vue';
import UserAvatar from '../components/UserAvatar.vue';
import UsersModel from '../models/UsersModel.js';
import { requestError } from '../utils.js';

const router = useRouter();
const profile = inject('profile');
const usersModel = UsersModel.create();

const busy = ref(true);
const users = ref([]);
const userDialog = useTemplateRef('userDialog');

function roleLabel(user) {
  return user.role === ROLES.OWNER ? 'Owner' : 'User';
}

function statusLabel(user) {
  if (!user.active) return 'Inactive';
  if (!user.inviteAccepted) return 'Invited';
  return 'Active';
}

function sortUsers(list) {
  return list.slice().sort((a, b) => {
    const aName = a.username || a.email || '';
    const bName = b.username || b.email || '';
    return aName.localeCompare(bName);
  });
}

async function refreshUsers() {
  const [error, result] = await usersModel.list();
  if (error) {
    notify({ type: 'danger', text: requestError('Could not load users', error) });
    return;
  }

  users.value = sortUsers(result);
}

function onAddUser() {
  userDialog.value.open();
}

function onUserAdded(userId) {
  router.push(`/settings/users/${userId}`);
}

onMounted(async function () {
  if (!profile.value.isAtLeastAdmin) return router.replace('/');

  await refreshUsers();
  busy.value = false;
});

</script>

<template>
  <div class="users-view">
    <UserDialog ref="userDialog" @success="onUserAdded" />

    <Section>
      <template #header-title>
        <span class="users-title">
          <Button tool plain icon="fa-solid fa-arrow-left" :href="'#/settings'" />
          <span>Users</span>
        </span>
      </template>
      <template #header-buttons>
        <Button @click="onAddUser()">Add user</Button>
      </template>

      <ProgressBar v-if="busy" mode="indeterminate" :show-label="false" :slim="true" :show-track="false" />
      <div v-else-if="users.length === 0" class="users-placeholder">No users yet</div>
      <div v-else class="users-list">
        <ListItem
          v-for="user in users"
          :key="user.id"
          :href="`#/settings/users/${user.id}`"
        >
          <template #left>
            <UserAvatar :name="user.displayName || user.username" :src="user.hasAvatar ? user.avatarUrl : ''" :size="36" radius="5px" />
          </template>
          <template #label>
            <span v-if="user.displayName" style="margin-right: 8px">{{ user.displayName }}</span>
            <span class="text-muted" v-if="user.username">{{ user.username }}</span>
          </template>
          <template #subtext>
            <span>{{ user.email }} · {{ roleLabel(user) }}</span>
            <span :class="user.active ? 'text-muted' : 'text-danger'"> · {{ statusLabel(user) }}</span>
          </template>
        </ListItem>
      </div>
    </Section>
  </div>
</template>

<style scoped>

.users-view {
  max-width: 720px;
  width: 100%;
  margin: 0 auto;
  padding: var(--header-offset) 24px 48px;
  box-sizing: border-box;
}

.users-placeholder {
  text-align: center;
  margin-top: 80px;
}

.users-title {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.users-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

</style>
