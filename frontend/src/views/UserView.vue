<script setup>

import { ref, computed, onMounted, useTemplateRef, inject } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useNotify, Button, ProgressBar, FormGroup, Switch, InputDialog, SettingsItem, ListItem } from '@cloudron/pankow';
import { prettyDecimalSize } from '@cloudron/pankow/utils';
const { notify } = useNotify();
import { ROLES } from '../constants.js';
import Section from '../components/Section.vue';
import EditableField from '../components/EditableField.vue';
import MailboxDialog from '../components/MailboxDialog.vue';
import MailboxEditDialog from '../components/MailboxEditDialog.vue';
import UsersModel from '../models/UsersModel.js';
import MailboxesModel from '../models/MailboxesModel.js';
import { requestError } from '../utils.js';

const route = useRoute();
const router = useRouter();
const profile = inject('profile');
const usersModel = UsersModel.create();
const mailboxesModel = MailboxesModel.create();

const busy = ref(true);
const mailboxesBusy = ref(true);
const user = ref({});
const isOwner = ref(false);
const saving = ref({ username: false, displayName: false, email: false, fallbackEmail: false });
const inputDialog = useTemplateRef('inputDialog');
const mailboxDialog = useTemplateRef('mailboxDialog');
const mailboxEditDialog = useTemplateRef('mailboxEditDialog');
const mailboxes = ref([]);
const mailDomains = ref([]);

const title = computed(() => user.value.displayName || user.value.username || user.value.email);
const isSelf = computed(() => user.value.id === profile.value.id);

function backToList() {
  router.push('/settings/users');
}

async function refresh() {
  const [error, result] = await usersModel.get(route.params.id);
  if (error) {
    notify({ type: 'danger', text: requestError('Could not load user', error) });
    return error;
  }

  user.value = result;
  isOwner.value = result.role === ROLES.OWNER;
  return null;
}

async function refreshMailboxes() {
  mailboxesBusy.value = true;

  try {
    const [domainsError, domains] = await mailboxesModel.listDomains();
    if (domainsError) {
      notify({ type: 'danger', text: requestError('Could not load mail domains', domainsError) });
      return;
    }

    mailDomains.value = domains;

    const result = [];
    for (const d of domains) {
      const [error, list] = await mailboxesModel.list(d.domain);
      if (error) {
        notify({ type: 'danger', text: requestError(`Could not load mailboxes for ${d.domain}`, error) });
        continue;
      }
      result.push(...list.filter(m => m.ownerType === 'user' && m.ownerId === user.value.id));
    }

    result.sort((a, b) => `${a.name}@${a.domain}`.localeCompare(`${b.name}@${b.domain}`));
    mailboxes.value = result;
  } finally {
    mailboxesBusy.value = false;
  }
}

function mailboxQuotaLabel(mailbox) {
  const quota = mailbox.storageQuota || 0;
  return quota === 0 ? 'Unlimited quota' : `${prettyDecimalSize(quota)} quota`;
}

function mailboxAliases(mailbox) {
  return (mailbox.aliases || []).map(a => `${a.name}@${a.domain}`).join(', ');
}

function onAddMailbox() {
  mailboxDialog.value.open();
}

function onEditMailbox(mailbox) {
  mailboxEditDialog.value.open(mailbox);
}

async function onRemoveMailbox(mailbox) {
  const yes = await inputDialog.value.confirm({
    title: 'Remove mailbox',
    message: `Remove mailbox <b>${mailbox.name}@${mailbox.domain}</b>?`,
    confirmStyle: 'danger',
    confirmLabel: 'Remove',
    rejectLabel: 'Cancel',
    rejectStyle: 'secondary'
  });

  if (!yes) return;

  const [error] = await mailboxesModel.remove(mailbox.domain, mailbox.name, false);
  if (error) {
    notify({ type: 'danger', text: requestError('Could not remove mailbox', error) });
    return;
  }

  await refreshMailboxes();
}

function createActionMenu(mailbox) {
  return [
    { icon: 'fa-solid fa-pen', label: 'Edit', action: () => onEditMailbox(mailbox) },
    { icon: 'fa-solid fa-trash-alt', label: 'Remove', quickAction: true, action: () => onRemoveMailbox(mailbox) },
  ];
}

async function onFieldSave(field, value) {
  saving.value[field] = true;
  const [error] = await usersModel.update(user.value.id, { [field]: value });
  saving.value[field] = false;
  if (error) {
    notify({ type: 'danger', text: requestError(`Could not set ${field}`, error) });
    return;
  }

  user.value[field] = value;
}

async function onToggleOwner(value) {
  const newRole = value ? ROLES.OWNER : ROLES.USER;
  const [error] = await usersModel.setRole(user.value.id, newRole);
  if (error) {
    isOwner.value = user.value.role === ROLES.OWNER;
    notify({ type: 'danger', text: requestError('Could not set role', error) });
    return;
  }

  user.value.role = newRole;
}

async function onToggleActive() {
  const [error] = await usersModel.setActive(user.value.id, !user.value.active);
  if (error) {
    notify({ type: 'danger', text: requestError('Could not set active', error) });
    return;
  }

  user.value.active = !user.value.active;
}

async function onRemove() {
  const yes = await inputDialog.value.confirm({
    title: 'Delete user',
    message: `Are you sure you want to remove <b>${user.value.username || user.value.email}</b>?`,
    confirmStyle: 'danger',
    confirmLabel: 'Delete',
    rejectLabel: 'Cancel',
    rejectStyle: 'secondary'
  });

  if (!yes) return;

  const [error] = await usersModel.remove(user.value.id);
  if (error) {
    notify({ type: 'danger', text: requestError('Could not remove user', error) });
    return;
  }

  backToList();
}

onMounted(async function () {
  if (!profile.value.isAtLeastAdmin) return router.replace('/');

  if (await refresh()) return backToList();

  await refreshMailboxes();

  busy.value = false;
});

</script>

<template>
  <div class="user-view">
    <InputDialog ref="inputDialog" />
    <MailboxDialog ref="mailboxDialog" :owner-id="user.id" @success="refreshMailboxes" />
    <MailboxEditDialog ref="mailboxEditDialog" :domains="mailDomains" @success="refreshMailboxes" />

    <Section>
      <template #header-title>
        <span class="user-title">
          <Button tool plain icon="fa-solid fa-arrow-left" :href="'#/settings/users'" />
          <span>{{ title }}</span>
        </span>
      </template>
      <template #header-buttons>
        <div class="action-buttons" v-if="!busy">
          <Button v-if="!isSelf" tool outline secondary @click="onToggleActive">{{ user.active ? 'Disable' : 'Enable' }}</Button>
          <Button v-if="!isSelf" tool outline danger @click="onRemove">Remove</Button>
        </div>
      </template>

      <ProgressBar v-if="busy" mode="indeterminate" :show-label="false" :slim="true" :show-track="false" />

      <div class="text-danger" v-if="!busy && !user.active" style="margin-bottom: 10px">This user is inactive.</div>

      <SettingsItem>
        <FormGroup v-if="user.username">
          <label>Username</label>
          <div>{{ user.username }}</div>
        </FormGroup>
        <EditableField v-else label="Username" :value="''" :saving="saving.username" required @save="onFieldSave('username', $event)" />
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
        </FormGroup>
        <Switch v-model="isOwner" :disabled="isSelf || !profile.isAtLeastOwner" @change="onToggleOwner" />
      </SettingsItem>
    </Section>

    <Section title="Mailboxes">
      <template #header-buttons>
        <Button @click="onAddMailbox()">Add mailbox</Button>
      </template>

      <ProgressBar v-if="mailboxesBusy" mode="indeterminate" :show-label="false" :slim="true" :show-track="false" />
      <div v-else-if="mailDomains.length === 0" class="mailboxes-placeholder">No mail domains configured.</div>
      <div v-else-if="mailboxes.length === 0" class="mailboxes-placeholder">No mailboxes yet.</div>
      <div v-else class="mailboxes-list">
        <ListItem
          v-for="mailbox in mailboxes"
          :key="`${mailbox.name}@${mailbox.domain}`"
          :actions="createActionMenu(mailbox)"
        >
          <template #label>{{ mailbox.name }}@{{ mailbox.domain }}</template>
          <template #subtext>
            <div v-if="mailbox.aliases && mailbox.aliases.length">Aliases: {{ mailboxAliases(mailbox) }}</div>
            <div>
              <span :class="mailbox.active ? 'text-muted' : 'text-danger'">{{ mailbox.active ? 'Active' : 'Inactive' }}</span>
              · {{ mailboxQuotaLabel(mailbox) }}
            </div>
          </template>
        </ListItem>
      </div>
    </Section>
  </div>
</template>

<style scoped>

.user-view {
  max-width: 720px;
  width: 100%;
  margin: 0 auto;
  padding: var(--header-offset) 24px 48px;
  box-sizing: border-box;
}

.user-title {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.action-buttons {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}

.mailboxes-placeholder {
  text-align: center;
  margin-top: 40px;
}

.mailboxes-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

</style>
