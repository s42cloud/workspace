<script setup>

import { ref, useTemplateRef } from 'vue';
import { Dialog, TextInput, FormGroup, InputGroup, SingleSelect } from '@cloudron/pankow';
import MailboxesModel from '../models/MailboxesModel.js';
import { requestError } from '../utils.js';

const props = defineProps({
  ownerId: { type: String, required: true },
});

const emit = defineEmits([ 'success' ]);

const mailboxesModel = MailboxesModel.create();

const dialog = useTemplateRef('dialog');

const busy = ref(false);
const formError = ref('');
const name = ref('');
const domain = ref('');
const domains = ref([]);

function domainOptions() {
  return domains.value.map(d => ({ domain: d.domain, label: '@' + d.domain }));
}

async function loadDomains() {
  const [error, result] = await mailboxesModel.listDomains();
  if (error) {
    formError.value = requestError('Could not load mail domains', error);
    return;
  }

  domains.value = result;
  if (!domain.value && domains.value.length) domain.value = domains.value[0].domain;
}

async function onSubmit() {
  if (!name.value || !domain.value) return;

  busy.value = true;
  formError.value = '';

  const [error] = await mailboxesModel.add(domain.value, name.value, {
    ownerId: props.ownerId,
    ownerType: 'user',
    active: true,
    skipFromValidation: false,
    enablePop3: false,
    storageQuota: 0,
    messagesQuota: 0,
  });

  if (error) {
    busy.value = false;
    formError.value = requestError('Could not add mailbox', error);
    return;
  }

  emit('success', { name: name.value, domain: domain.value });
  dialog.value.close();
  busy.value = false;
}

defineExpose({
  async open() {
    busy.value = false;
    formError.value = '';
    name.value = '';
    domain.value = '';

    await loadDomains();

    dialog.value.open();
  }
});

</script>

<template>
  <Dialog ref="dialog"
    title="Add mailbox"
    confirm-label="Add mailbox"
    :confirm-busy="busy"
    :confirm-active="!busy && !!name && !!domain"
    reject-style="secondary"
    reject-label="Cancel"
    :reject-active="!busy"
    @confirm="onSubmit()"
  >
    <div>
      <form @submit.prevent="onSubmit()" autocomplete="off">
        <fieldset :disabled="busy">
          <input type="submit" style="display: none;" />

          <div class="error-label" v-if="formError">{{ formError }}</div>

          <FormGroup>
            <label for="nameInput">Mailbox</label>
            <InputGroup>
              <TextInput id="nameInput" style="flex-grow: 1;" v-model="name" required />
              <SingleSelect v-model="domain" :options="domainOptions()" option-key="domain" option-label="label" />
            </InputGroup>
          </FormGroup>
        </fieldset>
      </form>
    </div>
  </Dialog>
</template>
