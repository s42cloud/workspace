<script setup>

import { ref, useTemplateRef } from 'vue';
import { Dialog, FormGroup, TextInput, ImagePicker } from '@cloudron/pankow';
import { getDataURLFromFile, requestError } from '../utils.js';
import ApplinksModel from '../models/ApplinksModel.js';

const emit = defineEmits([ 'success' ]);

const applinksModel = ApplinksModel.create();

const dialog = useTemplateRef('dialog');
const form = useTemplateRef('form');

const busy = ref(false);
const error = ref({});
const mode = ref('new'); // 'new' | 'edit'
const id = ref('');
const upstreamUri = ref('');
const label = ref('');
const iconUrl = ref('');

let iconFile = 'fallback'; // 'src' (keep existing) | 'fallback' (reset) | File (custom icon)
function onIconChanged(file) {
  iconFile = file;
}

const isFormValid = ref(false);
function checkValidity() {
  isFormValid.value = form.value ? form.value.checkValidity() : false;

  if (isFormValid.value) {
    try {
      new URL(upstreamUri.value);
    } catch (e) {
      isFormValid.value = false;
    }
  }
}

async function onSubmit() {
  if (!form.value.reportValidity()) return;

  busy.value = true;
  error.value = {};

  const data = {
    upstreamUri: upstreamUri.value,
  };

  // the add route requires accessRestriction to be present; omit it on update so we don't overwrite existing restrictions.
  // tags are intentionally never sent so existing tags are preserved on update.
  if (mode.value !== 'edit') data.accessRestriction = null;

  if (label.value) data.label = label.value;

  if (iconFile === 'fallback') {
    data.icon = '';
  } else if (iconFile !== 'src') {
    data.icon = (await getDataURLFromFile(iconFile)).replace(/^data:image\/[a-z]+;base64,/, '');
  }

  let submitError;
  if (mode.value === 'edit') [submitError] = await applinksModel.update(id.value, data);
  else [submitError] = await applinksModel.add(data);

  if (submitError) {
    const message = requestError('Could not save app link', submitError);
    if (submitError.status === 400 && message.toLowerCase().indexOf('upstreamuri') !== -1) {
      error.value.upstreamUri = message;
    } else {
      error.value.generic = message;
    }
    busy.value = false;
    return;
  }

  emit('success');
  dialog.value.close();
  busy.value = false;
}

defineExpose({
  open(applink) {
    error.value = {};
    mode.value = applink ? 'edit' : 'new';
    id.value = applink ? applink.id : '';
    upstreamUri.value = applink ? applink.upstreamUri : '';
    label.value = applink ? applink.label : '';
    iconUrl.value = applink ? applink.iconUrl : '';
    iconFile = applink?.iconUrl ? 'src' : 'fallback';

    dialog.value.open();

    setTimeout(checkValidity, 100); // update state of the confirm button
  }
});

</script>

<template>
  <Dialog ref="dialog"
    :title="mode === 'edit' ? 'Edit app link' : 'Add app link'"
    reject-label="Cancel"
    reject-style="secondary"
    :confirm-label="mode === 'edit' ? 'Save' : 'Add'"
    :confirm-active="!busy && isFormValid"
    :confirm-busy="busy"
    :reject-active="!busy"
    @confirm="onSubmit()"
  >
    <form @submit.prevent="onSubmit()" autocomplete="off" ref="form" @input="checkValidity()">
      <fieldset :disabled="busy">
        <input type="submit" style="display: none;" />

        <div class="error-label" v-if="error.generic">{{ error.generic }}</div>

        <FormGroup :has-error="!!error.upstreamUri">
          <label for="applinkUpstreamUri">Location (URL)</label>
          <TextInput id="applinkUpstreamUri" v-model="upstreamUri" required />
          <div class="error-label" v-if="error.upstreamUri">{{ error.upstreamUri }}</div>
        </FormGroup>

        <FormGroup>
          <label for="applinkLabel">Label</label>
          <TextInput id="applinkLabel" v-model="label" />
        </FormGroup>

        <FormGroup>
          <label>Icon</label>
          <ImagePicker mode="simple" :src="iconUrl" @changed="onIconChanged" :size="512" display-height="80px" style="width: 80px" />
        </FormGroup>
      </fieldset>
    </form>
  </Dialog>
</template>

<style scoped>

.error-label {
  color: var(--pankow-color-danger, #dc3545);
  margin-bottom: 8px;
}

</style>
