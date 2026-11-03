<script setup>

import { ref, computed, useTemplateRef } from 'vue';
import { Dialog, TextInput, FormGroup, InputGroup, SingleSelect, Switch, Button } from '@cloudron/pankow';
import { prettyDecimalSize } from '@cloudron/pankow/utils';
import MailboxesModel from '../models/MailboxesModel.js';
import { requestError } from '../utils.js';

const props = defineProps({
  domains: { type: Array, default: () => [] },
});

const emit = defineEmits([ 'success' ]);

const mailboxesModel = MailboxesModel.create();

const dialog = useTemplateRef('dialog');

const busy = ref(false);
const formError = ref('');

const name = ref('');
const domain = ref('');

const STORAGE_QUOTA_UNLIMITED = 0;
const STORAGE_QUOTA_STEP = 500 * 1000 * 1000;
const STORAGE_QUOTA_MIN = 500 * 1000 * 1000;
const STORAGE_QUOTA_MAX = 100 * 1000 * 1000 * 1000;
const storageQuotaTicks = [];
for (let quota = STORAGE_QUOTA_MIN; quota <= STORAGE_QUOTA_MAX; quota += STORAGE_QUOTA_STEP) storageQuotaTicks.push(quota);
storageQuotaTicks.push(STORAGE_QUOTA_UNLIMITED);

const storageQuotaIndex = ref(storageQuotaTicks.length - 1);
const original = ref({});
const active = ref(true);
const enablePop3 = ref(false);
const notes = ref('');
const aliasesDraft = ref([]);

const fullName = computed(() => name.value && domain.value ? `${name.value}@${domain.value}` : '');

const storageQuotaLabel = computed(() => {
  const quota = storageQuotaTicks[parseInt(storageQuotaIndex.value, 10)];
  return quota === STORAGE_QUOTA_UNLIMITED ? 'Unlimited' : prettyDecimalSize(quota);
});

function domainOptions() {
  return props.domains.map(d => ({ domain: d.domain, label: '@' + d.domain }));
}

function storageQuotaIndexFor(quota) {
  if (!quota) return storageQuotaTicks.length - 1;
  const exact = storageQuotaTicks.indexOf(quota);
  if (exact !== -1) return exact;
  let best = 0;
  let bestDiff = Infinity;
  for (let i = 0; i < storageQuotaTicks.length - 1; i++) {
    const diff = Math.abs(storageQuotaTicks[i] - quota);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = i;
    }
  }
  return best;
}

function onAddAlias() {
  aliasesDraft.value.push({ name: '', domain: domain.value });
}

function onRemoveAlias(index) {
  aliasesDraft.value.splice(index, 1);
}

async function onSubmit() {
  busy.value = true;
  formError.value = '';

  const updates = {};
  if (active.value !== original.value.active) updates.active = active.value;
  if (enablePop3.value !== original.value.enablePop3) updates.enablePop3 = enablePop3.value;
  const quota = storageQuotaTicks[parseInt(storageQuotaIndex.value, 10)];
  if (quota !== (original.value.storageQuota || 0)) updates.storageQuota = quota;

  if (Object.keys(updates).length) {
    const [error] = await mailboxesModel.update(domain.value, name.value, updates);
    if (error) {
      busy.value = false;
      formError.value = requestError('Could not update mailbox', error);
      return;
    }
  }

  const nextAliases = aliasesDraft.value.filter(a => a.name);
  if (JSON.stringify(nextAliases) !== JSON.stringify(original.value.aliases || [])) {
    const [error] = await mailboxesModel.setAliases(domain.value, name.value, nextAliases);
    if (error) {
      busy.value = false;
      formError.value = requestError('Could not update aliases', error);
      return;
    }
  }

  if (notes.value !== (original.value.notes || '')) {
    const [error] = await mailboxesModel.setNotes(domain.value, name.value, notes.value);
    if (error) {
      busy.value = false;
      formError.value = requestError('Could not update notes', error);
      return;
    }
  }

  emit('success');
  dialog.value.close();
  busy.value = false;
}

defineExpose({
  open(mailbox) {
    busy.value = false;
    formError.value = '';

    original.value = mailbox;
    name.value = mailbox.name;
    domain.value = mailbox.domain;
    active.value = !!mailbox.active;
    enablePop3.value = !!mailbox.enablePop3;
    notes.value = mailbox.notes || '';
    storageQuotaIndex.value = storageQuotaIndexFor(mailbox.storageQuota || 0);
    aliasesDraft.value = (mailbox.aliases || []).map(a => ({ name: a.name, domain: a.domain }));

    dialog.value.open();
  }
});

</script>

<template>
  <Dialog ref="dialog"
    title="Edit mailbox"
    confirm-label="Save"
    :confirm-busy="busy"
    :confirm-active="!busy"
    reject-style="secondary"
    reject-label="Cancel"
    :reject-active="!busy"
    @confirm="onSubmit()"
  >
    <div>
      <div class="error-label" v-if="formError">{{ formError }}</div>

      <FormGroup>
        <label>Mailbox</label>
        <div>{{ fullName }}</div>
      </FormGroup>

      <FormGroup>
        <label>Storage quota: {{ storageQuotaLabel }}</label>
        <input style="width: 100%;" type="range" v-model="storageQuotaIndex" step="1" min="0" :max="storageQuotaTicks.length - 1" :disabled="busy" />
      </FormGroup>

      <FormGroup>
        <label>Active</label>
        <Switch v-model="active" :disabled="busy" />
      </FormGroup>

      <FormGroup>
        <label>POP3</label>
        <Switch v-model="enablePop3" :disabled="busy" />
      </FormGroup>

      <FormGroup>
        <label>Aliases</label>
        <div v-for="(alias, index) in aliasesDraft" :key="index" style="margin: 5px 0;">
          <InputGroup>
            <TextInput style="flex-grow: 1;" v-model="alias.name" :disabled="busy" />
            <SingleSelect v-model="alias.domain" :options="domainOptions()" option-key="domain" option-label="label" :disabled="busy" />
            <Button tool danger icon="fa-solid fa-trash-alt" :disabled="busy" @click="onRemoveAlias(index)" />
          </InputGroup>
        </div>
        <div v-if="aliasesDraft.length === 0" class="text-muted">No aliases</div>
        <div class="actionable" @click="onAddAlias()">Add alias</div>
      </FormGroup>

      <FormGroup>
        <label>Notes</label>
        <TextInput v-model="notes" maxlength="1024" style="width: 100%;" :disabled="busy" />
      </FormGroup>
    </div>
  </Dialog>
</template>
