<script setup>

import { ref, computed, useTemplateRef } from 'vue';
import { Dialog, FormGroup, InputGroup, TextInput } from '@cloudron/pankow';
import AppsModel from '../models/AppsModel.js';
import { requestError } from '../utils.js';

const emit = defineEmits([ 'success' ]);

const appsModel = AppsModel.create();

const dialog = useTemplateRef('dialog');

const app = ref(null);
const busy = ref(false);
const formError = ref('');
const primary = ref('');
const secondaries = ref([]);

const title = computed(function () {
  return app.value ? `Edit ${appName(app.value)}` : 'Edit location';
});

const canSubmit = computed(function () {
  if (busy.value) return false;
  if (!primary.value) return false;
  return secondaries.value.every(function (sd) { return !!sd.subdomain; });
});

function appName(a) {
  return a.label || a.manifest?.title || a.fqdn || a.id;
}

function secondaryTitle(sd) {
  return app.value?.manifest?.httpPorts?.[sd.environmentVariable]?.title || sd.environmentVariable;
}

function secondaryDescription(sd) {
  return app.value?.manifest?.httpPorts?.[sd.environmentVariable]?.description || '';
}

async function onSubmit() {
  if (!canSubmit.value) return;

  busy.value = true;
  formError.value = '';

  const secondaryDomains = {};
  for (const sd of secondaries.value) {
    secondaryDomains[sd.environmentVariable] = { domain: sd.domain, subdomain: sd.subdomain.toLowerCase() };
  }

  // setLocation() resets these unless explicitly passed, so preserve the current values
  const data = {
    subdomain: primary.value.toLowerCase(),
    domain: app.value.domain,
    ports: Object.fromEntries(Object.entries(app.value.portBindings || {}).map(function ([ env, binding ]) { return [ env, binding.hostPort ]; })),
    secondaryDomains,
    redirectDomains: app.value.redirectDomains || [],
    aliasDomains: app.value.aliasDomains || []
  };

  const [error, taskId] = await appsModel.configure(app.value.id, 'location', data);
  if (error) {
    busy.value = false;
    formError.value = requestError('Could not change location', error);
    return;
  }

  emit('success', taskId);
  dialog.value.close();
  busy.value = false;
}

defineExpose({
  open(a) {
    // reset on open (not on close), else the values jump while the dialog animates out
    app.value = a;
    busy.value = false;
    formError.value = '';
    primary.value = a.subdomain || '';
    secondaries.value = (a.secondaryDomains || []).map(function (sd) {
      return { environmentVariable: sd.environmentVariable, domain: sd.domain, subdomain: sd.subdomain || '' };
    });

    dialog.value.open();
  }
});

</script>

<template>
  <Dialog ref="dialog"
    :title="title"
    confirm-label="Save"
    :confirm-busy="busy"
    :confirm-active="!busy && canSubmit"
    reject-style="secondary"
    reject-label="Cancel"
    :reject-active="!busy"
    :dismissable="!busy"
    @confirm="onSubmit()"
  >
    <form @submit.prevent="onSubmit()" autocomplete="off">
      <fieldset :disabled="busy">
        <input style="display: none;" type="submit" :disabled="busy"/>

        <div class="error-label" v-if="formError">{{ formError }}</div>

        <FormGroup>
          <label>Address</label>
          <InputGroup>
            <TextInput v-model="primary" :disabled="busy" required style="flex-grow: 1;"/>
            <span class="domain-addon">.{{ app?.domain }}</span>
          </InputGroup>
        </FormGroup>

        <FormGroup v-for="sd in secondaries" :key="sd.environmentVariable">
          <label>{{ secondaryTitle(sd) }}</label>
          <div description v-if="secondaryDescription(sd)">{{ secondaryDescription(sd) }}</div>
          <InputGroup>
            <TextInput v-model="sd.subdomain" :disabled="busy" required style="flex-grow: 1;"/>
            <span class="domain-addon">.{{ sd.domain }}</span>
          </InputGroup>
        </FormGroup>
      </fieldset>
    </form>
  </Dialog>
</template>

<style scoped>

.domain-addon {
  display: flex;
  align-items: center;
  padding: 0 var(--pankow-input-horizontal-padding);
  color: var(--pankow-color-text-secondary);
  background: var(--pankow-input-readonly-background-color);
  border: 1px solid var(--pankow-input-border-color);
  border-left: none;
  font-size: 14px;
  white-space: nowrap;
}

</style>
