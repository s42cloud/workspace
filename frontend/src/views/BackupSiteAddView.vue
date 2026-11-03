<script setup>

import { ref, onMounted, useTemplateRef, watch, inject } from 'vue';
import { useRouter } from 'vue-router';
import { FormGroup, TextInput, PasswordInput, Button, Checkbox, SectionItem } from '@cloudron/pankow';
import { REGIONS_CONTABO, REGIONS_VULTR, REGIONS_IONOS, REGIONS_OVH, REGIONS_LINODE, REGIONS_SCALEWAY, REGIONS_WASABI } from '../constants.js';
import { s3like, mountlike, requestError } from '../utils.js';
import BackupProviderForm from '../components/BackupProviderForm.vue';
import BackupSitesModel from '../models/BackupSitesModel.js';

const router = useRouter();
const profile = inject('profile');

const backupSitesModel = BackupSitesModel.create();
const ready = ref(false);

const name = ref('');
const useEncryption = ref(false);
const encryptionPassword = ref('');
const encryptionPasswordRepeat = ref('');
const encryptedFilenames = ref(false);
const encryptionPasswordHint = ref('');
const formError = ref({});
const busy = ref(false);
const provider = ref('');
const providerConfig = ref({
  mountOptions: {},
  prefix: '',
});
const limits = ref({});
const format = ref('');

async function onSubmit() {
  if (!form.value.reportValidity()) return;

  if (useEncryption.value && (!encryptionPassword.value || encryptionPassword.value.length < 8 || encryptionPassword.value !== encryptionPasswordRepeat.value)) return;

  const schedulePattern = '00 00 2,23,11,7,8 * * 3,5,6,0';
  const retention = { keepWithinSecs: 7 * 24 * 60 * 60 };

  const data = {};

  if (s3like(provider.value)) {
    data.endpoint = providerConfig.value.endpoint;
    data.prefix = providerConfig.value.prefix;
    data.bucket = providerConfig.value.bucket;
    data.accessKeyId = providerConfig.value.accessKeyId;
    data.secretAccessKey = providerConfig.value.secretAccessKey;

    if (provider.value === 's3') {
      data.region = providerConfig.value.region || undefined;
      delete data.endpoint;
    } else if (provider.value === 'minio' || provider.value === 's3-v4-compat') {
      data.region = providerConfig.value.region || 'us-east-1';
      data.acceptSelfSignedCerts = providerConfig.value.acceptSelfSignedCerts;
      data.s3ForcePathStyle = true;
    } else if (provider.value === 'exoscale-sos') {
      data.region = 'us-east-1';
      data.signatureVersion = 'v4';
    } else if (provider.value === 'wasabi') {
      data.region = REGIONS_WASABI.find(function (x) { return x.value === data.endpoint; }).region;
      data.signatureVersion = 'v4';
    } else if (provider.value === 'scaleway-objectstorage') {
      data.region = REGIONS_SCALEWAY.find(function (x) { return x.value === data.endpoint; }).region;
      data.signatureVersion = 'v4';
    } else if (provider.value === 'linode-objectstorage') {
      data.region = REGIONS_LINODE.find(function (x) { return x.value === data.endpoint; }).region;
      data.signatureVersion = 'v4';
    } else if (provider.value === 'ovh-objectstorage') {
      data.region = REGIONS_OVH.find(function (x) { return x.value === data.endpoint; }).region;
      data.signatureVersion = 'v4';
    } else if (provider.value === 'ionos-objectstorage') {
      data.region = REGIONS_IONOS.find(function (x) { return x.value === data.endpoint; }).region;
      data.signatureVersion = 'v4';
    } else if (provider.value === 'vultr-objectstorage') {
      data.region = REGIONS_VULTR.find(function (x) { return x.value === data.endpoint; }).region;
      data.signatureVersion = 'v4';
    } else if (provider.value === 'contabo-objectstorage') {
      data.region = REGIONS_CONTABO.find(function (x) { return x.value === data.endpoint; }).region;
      data.signatureVersion = 'v4';
      data.s3ForcePathStyle = true;
    } else if (provider.value === 'upcloud-objectstorage') {
      const m = /^.*\.(.*)\.upcloudobjects.com$/.exec(data.endpoint);
      data.region = m ? m[1] : 'us-east-1';
      data.signatureVersion = 'v4';
    } else if (provider.value === 'digitalocean-spaces') {
      data.region = 'us-east-1';
    } else if (provider.value === 'hetzner-objectstorage') {
      data.region = 'us-east-1';
      data.signatureVersion = 'v4';
    } else if (provider.value === 'synology-c2-objectstorage') {
      data.region = 'us-east-1';
      data.signatureVersion = 'v4';
    }
  } else if (mountlike(provider.value)) {
    data.prefix = providerConfig.value.prefix;
    data.noHardlinks = !providerConfig.value.useHardlinks;
    data.mountOptions = {};

    if (provider.value === 'cifs' || provider.value === 'sshfs' || provider.value === 'nfs') {
      data.mountOptions.host = providerConfig.value.mountOptionHost;
      data.mountOptions.remoteDir = providerConfig.value.mountOptionRemoteDir;

      if (provider.value === 'cifs') {
        data.mountOptions.username = providerConfig.value.mountOptionUsername;
        data.mountOptions.password = providerConfig.value.mountOptionPassword;
        data.mountOptions.seal = !!providerConfig.value.mountOptionSeal;
        data.preserveAttributes = !!providerConfig.value.preserveAttributes;
      } else if (provider.value === 'sshfs') {
        data.mountOptions.user = providerConfig.value.mountOptionUser;
        data.mountOptions.port = parseInt(providerConfig.value.mountOptionPort);
        data.mountOptions.privateKey = providerConfig.value.mountOptionPrivateKey;
        data.preserveAttributes = true;
      }
    } else if (provider.value === 'ext4' || provider.value === 'xfs') {
      data.mountOptions.diskPath = providerConfig.value.mountOptionDiskPath;
      data.preserveAttributes = true;
    } else if (provider.value === 'mountpoint') {
      data.mountPoint = providerConfig.value.mountPoint;
      data.chown = !!providerConfig.value.chown;
      data.preserveAttributes = !!providerConfig.value.preserveAttributes;
    }
  } else if (provider.value === 'filesystem') {
    data.backupDir = providerConfig.value.backupDir;
    data.noHardlinks = !providerConfig.value.useHardlinks;
    data.preserveAttributes = true;
  } else if (provider.value === 'gcs') {
    data.bucket = providerConfig.value.bucket;
    data.prefix = providerConfig.value.prefix;
    data.projectId = providerConfig.value.projectId;
    data.credentials = providerConfig.value.credentials;
  }

  const limitsConfig = {
    memoryLimit: parseInt(limits.value.memoryLimit),
    syncConcurrency: parseInt(limits.value.syncConcurrency),
    copyConcurrency: parseInt(limits.value.copyConcurrency),
    downloadConcurrency: parseInt(limits.value.downloadConcurrency),
    uploadPartSize: parseInt(limits.value.uploadPartSize),
  };

  formError.value = {};
  busy.value = true;

  const [error, result] = await backupSitesModel.add(name.value, format.value, provider.value, data, schedulePattern, retention, limitsConfig);
  if (error) {
    formError.value.generic = requestError('Could not add site', error);
    busy.value = false;
    return console.error(error);
  }

  const newSiteId = result;

  if (useEncryption.value) {
    const [encError] = await backupSitesModel.setEncryption(newSiteId, encryptionPassword.value, encryptedFilenames.value, encryptionPasswordHint.value);
    if (encError) {
      if (encError.body && encError.body.message.indexOf('password') === 0) {
        formError.value.password = encError.body.message;
      } else {
        formError.value.generic = requestError('Could not set encryption', encError);
      }
      busy.value = false;
      return console.error(encError);
    }
  }

  router.push('/settings/backups');
}

watch(encryptionPassword, () => {
  formError.value.password = null;
});

const form = useTemplateRef('form');
const isFormValid = ref(false);
function checkValidity() {
  if (!form.value) {
    isFormValid.value = false;
    return;
  }

  if (!form.value.checkValidity()) {
    isFormValid.value = false;
    return;
  }

  if (useEncryption.value && (!encryptionPassword.value || encryptionPassword.value.length < 8 || encryptionPassword.value !== encryptionPasswordRepeat.value)) {
    isFormValid.value = false;
    return;
  }

  isFormValid.value = true;
}

onMounted(async function () {
  if (!profile.value.isAtLeastAdmin) return router.replace('/');

  ready.value = true;

  limits.value.memoryLimit = 1024 * 1024 * 1024;
  limits.value.uploadPartSize = 50 * 1024 * 1024;
  limits.value.syncConcurrency = 10;
  limits.value.downloadConcurrency = 10;
  limits.value.copyConcurrency = 10;

  providerConfig.value.mountOptions = {};
  providerConfig.value.useHardlinks = false;

  setTimeout(checkValidity, 100);
});

</script>

<template>
  <div class="content" v-if="ready">
    <SectionItem title="Add backup site">
      <template #header-buttons-left>
        <Button secondary tool plain icon="fa-solid fa-arrow-left" @click="router.push('/settings/backups')"></Button>
      </template>
      <form @submit.prevent="onSubmit()" autocomplete="off" ref="form" @input="checkValidity()">
        <fieldset :disabled="busy">
          <input style="display: none;" type="submit"/>

          <FormGroup>
            <label for="nameInput">Name</label>
            <TextInput id="nameInput" v-model="name" required/>
          </FormGroup>

          <BackupProviderForm v-model:provider="provider" v-model:format="format" v-model:provider-config="providerConfig" :form-error="formError"/>

          <Checkbox v-model="useEncryption" label="Encrypt backups"/>

          <div v-if="useEncryption" style="margin-top: 12px;">
            <FormGroup>
              <label for="encryptionPassswordInput">Encryption password</label>
              <PasswordInput id="encryptionPassswordInput" v-model="encryptionPassword" required minlength="8" />
              <div class="warning-label">If you lose this password, you will not be able to restore your backups.</div>
              <div class="error-label" v-if="formError.password">{{ formError.password }}</div>
            </FormGroup>
            <FormGroup>
              <label for="encryptionPassswordRepeatInput">Repeat encryption password</label>
              <PasswordInput id="encryptionPassswordRepeatInput" v-model="encryptionPasswordRepeat" required />
              <div class="error-label" v-if="encryptionPasswordRepeat && encryptionPassword !== encryptionPasswordRepeat">Passwords do not match</div>
            </FormGroup>
            <FormGroup>
              <label for="encryptionPassswordHintInput">Password hint</label>
              <TextInput id="encryptionPassswordHintInput" v-model="encryptionPasswordHint" />
            </FormGroup>
            <Checkbox v-if="format === 'rsync'" v-model="encryptedFilenames" label="Also encrypt file names"/>
          </div>

          <div style="display: flex; gap: 6px; align-items: end; justify-content: end; margin-top: 10px;">
            <Button primary :disabled="busy || !isFormValid" :loading="busy" @click="onSubmit()">Add</Button>
          </div>
        </fieldset>
      </form>
    </SectionItem>
  </div>
</template>

<style scoped>
.content {
  max-width: 900px;
  width: 100%;
  margin: 0 auto;
  padding: var(--header-offset) 24px 48px;
  box-sizing: border-box;
}
</style>
