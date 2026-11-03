<script setup>

import { ref, onMounted, useTemplateRef, computed, inject } from 'vue';
import { useRouter } from 'vue-router';
import { useNotify, Button, Dialog, FormGroup, SettingsItem } from '@cloudron/pankow';
const { notify } = useNotify();
import Section from '../components/Section.vue';
import NetworkModel from '../models/NetworkModel.js';
import { requestError } from '../utils.js';

const router = useRouter();
const profile = inject('profile');
const networkModel = NetworkModel.create();

const blocklistLength = ref(0);
const blocklist = ref('');
const blocklistDialog = useTemplateRef('blocklistDialog');
const editBlocklistError = ref('');
const editBlocklistBusy = ref(false);
const editBlocklist = ref('');
const isBlocklistValid = computed(() => {
  return true;
});

async function refreshBlocklist() {
  const [error, result] = await networkModel.getBlocklist();
  if (error) {
    notify({ type: 'danger', text: requestError('Could not get blocklist', error) });
    return;
  }

  blocklist.value = result;
  blocklistLength.value = result.split('\n').filter(function (l) { return l.length !== 0 && l[0] !== '#'; }).length;
}

function onBlocklistConfigure() {
  editBlocklistBusy.value = false;
  editBlocklistError.value = '';
  editBlocklist.value = blocklist.value;

  blocklistDialog.value.open();
}

async function onBlocklistSubmit() {
  if (!isBlocklistValid.value) return;

  editBlocklistBusy.value = true;
  const [error] = await networkModel.setBlocklist(editBlocklist.value);
  if (error) {
    editBlocklistBusy.value = false;
    editBlocklistError.value = requestError('Could not set blocklist', error);
    return;
  }

  await refreshBlocklist();

  blocklistDialog.value.close();
  editBlocklistBusy.value = false;
}

const trustedIpsLength = ref(0);
const trustedIps = ref('');
const trustedIpsDialog = useTemplateRef('trustedIpsDialog');
const editTrustedIpsError = ref('');
const editTrustedIpsBusy = ref(false);
const editTrustedIps = ref('');
const isTrustedIpsValid = computed(() => {
  return true;
});

function onTrustedIpsConfigure() {
  editTrustedIpsError.value = '';
  editTrustedIpsBusy.value = false;
  editTrustedIps.value = trustedIps.value;

  trustedIpsDialog.value.open();
}

async function onTrustedIpsSubmit() {
  if (!isTrustedIpsValid.value) return;

  editTrustedIpsBusy.value = true;
  const [error] = await networkModel.setTrustedIps(editTrustedIps.value);
  if (error) {
    editTrustedIpsBusy.value = false;
    editTrustedIpsError.value = requestError('Could not set trusted IPs', error);
    return;
  }

  await refreshTrustedIps();

  trustedIpsDialog.value.close();
  editTrustedIpsBusy.value = false;
}

async function refreshTrustedIps() {
  const [error, result] = await networkModel.getTrustedIps();
  if (error) {
    notify({ type: 'danger', text: requestError('Could not get trusted IPs', error) });
    return;
  }

  trustedIps.value = result;
  trustedIpsLength.value = result.split('\n').filter(function (l) { return l.length !== 0 && l[0] !== '#'; }).length;
}

onMounted(async function () {
  if (!profile.value.isAtLeastAdmin) return router.replace('/');

  await refreshBlocklist();
  await refreshTrustedIps();
});

</script>

<template>
  <div class="firewall-view">
    <Dialog ref="blocklistDialog"
      :title="'Firewall configuration'"
      :confirm-label="'Save'"
      :confirm-busy="editBlocklistBusy"
      :confirm-active="!editBlocklistBusy && isBlocklistValid"
      :reject-label="'Cancel'"
      reject-style="secondary"
      @confirm="onBlocklistSubmit()"
    >
      <div>
        <div class="small">Matched IP addresses will be blocked from accessing the server, including the mail server, the dashboard, and all apps. Make sure not to block your own IP.</div>
        <br/>
        <form novalidate @submit.prevent="onBlocklistSubmit()" autocomplete="off">
          <fieldset :disabled="editBlocklistBusy">
            <input style="display: none" type="submit" :disabled="editBlocklistBusy || !isBlocklistValid"/>
            <FormGroup>
              <label for="blocklistInput">Blocked IPs &amp; ranges</label>
              <div description>Line separated IP addresses or subnets</div>
              <div class="error-label" v-if="editBlocklistError">{{ editBlocklistError }}</div>
              <textarea id="blocklistInput" v-model="editBlocklist" rows="4"></textarea>
            </FormGroup>
          </fieldset>
        </form>
      </div>
    </Dialog>

    <Dialog ref="trustedIpsDialog"
      :title="'Configure trusted IPs'"
      :confirm-label="'Save'"
      :confirm-busy="editTrustedIpsBusy"
      :confirm-active="!editTrustedIpsBusy && isTrustedIpsValid"
      :reject-label="'Cancel'"
      reject-style="secondary"
      @confirm="onTrustedIpsSubmit()"
    >
      <div>
        <div class="small">HTTP headers from matching IP addresses will be trusted.</div>
        <br/>
        <form novalidate @submit.prevent="onTrustedIpsSubmit()" autocomplete="off">
          <fieldset :disabled="editTrustedIpsBusy">
            <input style="display: none;" type="submit" :disabled="editTrustedIpsBusy || !isTrustedIpsValid"/>
            <FormGroup>
              <label for="trustedIpsInput">Trusted IPs &amp; ranges</label>
              <div description>Line separated IP addresses or subnets</div>
              <div class="error-label" v-if="editTrustedIpsError">{{ editTrustedIpsError }}</div>
              <textarea id="trustedIpsInput" v-model="editTrustedIps" rows="4"></textarea>
            </FormGroup>
          </fieldset>
        </form>
      </div>
    </Dialog>

    <Section>
      <template #header-title>
        <span class="firewall-title">
          <Button tool plain icon="fa-solid fa-arrow-left" :href="'#/settings'" />
          <span>Firewall</span>
        </span>
      </template>

      <SettingsItem>
        <FormGroup>
          <label>Blocked IPs &amp; ranges</label>
          <div>{{ blocklistLength }} IP(s) blocked</div>
        </FormGroup>
        <div style="display: flex; align-items: center">
          <Button tool plain @click="onBlocklistConfigure()">Edit</Button>
        </div>
      </SettingsItem>

      <SettingsItem>
        <FormGroup>
          <label>Trusted IPs &amp; ranges</label>
          <div>{{ trustedIpsLength }} IPs trusted</div>
        </FormGroup>
        <div style="display: flex; align-items: center">
          <Button tool plain @click="onTrustedIpsConfigure()">Edit</Button>
        </div>
      </SettingsItem>
    </Section>
  </div>
</template>

<style scoped>

.firewall-view {
  max-width: 720px;
  width: 100%;
  margin: 0 auto;
  padding: var(--header-offset) 24px 48px;
  box-sizing: border-box;
}

.firewall-title {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.error-label {
  color: var(--pankow-color-danger, #dc3545);
}

</style>
