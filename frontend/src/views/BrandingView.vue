<script setup>

import { ref, onMounted, inject } from 'vue';
import { useRouter } from 'vue-router';
import { useNotify, Button, SettingsItem, ImagePicker } from '@cloudron/pankow';
const { notify } = useNotify();
import Section from '../components/Section.vue';
import EditableField from '../components/EditableField.vue';
import BrandingModel from '../models/BrandingModel.js';
import DashboardModel from '../models/DashboardModel.js';
import { requestError } from '../utils.js';

const router = useRouter();
const profile = inject('profile');
const brandingModel = BrandingModel.create();
const dashboardModel = DashboardModel.create();

const avatarUrl = ref(`/api/v1/cloudron/avatar?${String(Math.random()).slice(2)}`);
const backgroundUrl = ref(`/api/v1/cloudron/background?${String(Math.random()).slice(2)}`);

const name = ref('');
const savingName = ref(false);
const nameError = ref('');

const footer = ref('');
const savingFooter = ref(false);
const footerError = ref('');

async function onNameSave(newName) {
  nameError.value = '';

  savingName.value = true;

  const [error] = await brandingModel.setName(newName);
  savingName.value = false;
  if (error) {
    nameError.value = requestError('Could not set name', error);
    return;
  }

  name.value = newName;
}

async function onFooterSave(newFooter) {
  footerError.value = '';

  savingFooter.value = true;

  const [error] = await brandingModel.setFooter(newFooter);
  savingFooter.value = false;
  if (error) {
    footerError.value = requestError('Could not set footer', error);
    return;
  }

  footer.value = newFooter;
}

async function onAvatarSubmit(file) {
  const [error] = await brandingModel.setAvatar(file);
  if (error) {
    notify({ type: 'danger', text: requestError('Could not set avatar', error) });
    return error;
  }

  return null;
}

async function onBackgroundSubmit(file) {
  const [error] = await brandingModel.setBackground(file);
  if (error) {
    notify({ type: 'danger', text: requestError('Could not set background', error) });
    return error;
  }

  return null;
}

async function onBackgroundUnset() {
  const [error] = await brandingModel.unsetBackground();
  if (error) {
    notify({ type: 'danger', text: requestError('Could not unset background', error) });
    return error;
  }

  return null;
}

onMounted(async function () {
  if (!profile.value.isAtLeastAdmin) return router.replace('/');

  let [error, result] = await dashboardModel.config();
  if (error) return console.error(error);
  name.value = result.cloudronName;

  [error, result] = await brandingModel.getFooter();
  if (error) return console.error(error);
  footer.value = result;
});

</script>

<template>
  <div class="branding-view">
    <Section>
      <template #header-title>
        <span class="branding-title">
          <Button tool plain icon="fa-solid fa-arrow-left" :href="'#/settings'" />
          <span>Branding</span>
        </span>
      </template>

      <div class="branding-images">
        <div class="branding-image">
          <label>Logo</label>
          <ImagePicker mode="editable" :src="avatarUrl" :save-handler="onAvatarSubmit" :size="512" display-height="128px" />
        </div>

        <div class="branding-image">
          <label>Background image</label>
          <ImagePicker mode="editable" :src="backgroundUrl" :save-handler="onBackgroundSubmit" :unset-handler="onBackgroundUnset" display-height="128px" :max-size="1280" />
        </div>
      </div>

      <SettingsItem>
        <EditableField :label="'Workspace name'" :saving="savingName" :value="name" @save="onNameSave" :maxlength="64" />
        <template #bottom>
          <div class="error-label" v-if="nameError">{{ nameError }}</div>
        </template>
      </SettingsItem>

      <SettingsItem>
        <EditableField :label="'Footer'" helpUrl="https://docs.cloudron.io/branding/#footer" multiline markdown :saving="savingFooter" :value="footer" @save="onFooterSave" />
        <template #bottom>
          <div class="error-label" v-if="footerError">{{ footerError }}</div>
        </template>
      </SettingsItem>
    </Section>
  </div>
</template>

<style scoped>

.branding-view {
  max-width: 720px;
  width: 100%;
  margin: 0 auto;
  padding: var(--header-offset) 24px 48px;
  box-sizing: border-box;
}

.branding-title {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.branding-images {
  display: flex;
  justify-content: space-around;
  flex-wrap: wrap;
  gap: 20px;
  margin-bottom: 20px;
}

.branding-image {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}

.error-label {
  color: var(--pankow-color-danger, #dc3545);
}

</style>
