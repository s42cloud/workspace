<script setup>
import { ref, onMounted } from 'vue';
import { useNotify, Button, ClipboardButton, ProgressBar } from '@cloudron/pankow';
import { get } from '../api.js';

const { notify } = useNotify();

const busy = ref(true);
const checking = ref(false);
const checked = ref(false);
const domain = ref('');
const records = ref([]);

async function load(check) {
  const result = await get(`/api/admin/mail/dns_records${check ? '?check=true' : ''}`);
  if (!result.ok) return notify({ type: 'danger', text: result.message || 'Could not load the mail DNS records' });
  domain.value = result.body.domain;
  records.value = result.body.records;
  checked.value = check;
}

async function onCheck() {
  checking.value = true;
  await load(true);
  checking.value = false;
}

onMounted(async function () {
  await load(false);
  busy.value = false;
  await onCheck();
});
</script>

<template>
  <ProgressBar v-if="busy" mode="indeterminate" :show-label="false" :slim="true" :show-track="false" />
  <div v-else>
    <p>
      Add these records at the DNS provider of <b>{{ domain }}</b>, so that mail for <b>{{ domain }}</b> reaches this
      server and other mail servers accept the mail it sends.
    </p>

    <div v-for="record in records" :key="record.type + record.name" class="mail-dns-record">
      <div class="mail-dns-record-header">
        <span class="mail-dns-record-type">{{ record.type }}</span>
        <span class="mail-dns-record-name">{{ record.name }}</span>
        <span v-if="checked" :class="record.ok ? 'text-success' : 'text-danger'">{{ record.ok ? 'Found' : (record.found.length ? 'Different' : 'Missing') }}</span>
      </div>
      <div class="mail-dns-record-value">
        <code>{{ record.value }}</code>
        <ClipboardButton :value="record.value" />
      </div>
      <div v-if="checked && !record.ok && record.found.length" class="text-muted mail-dns-record-found">
        Now: <code v-for="value in record.found" :key="value">{{ value }}</code>
      </div>
      <div v-if="record.error" class="text-danger">{{ record.error }}</div>
      <p v-if="record.type === 'PTR'" class="text-muted">
        The reverse DNS record of the server IP is not set at the DNS provider, but at the hosting provider of the server.
        On DigitalOcean, rename the droplet to <b>{{ record.value }}</b>.
      </p>
    </div>

    <Button tool outline secondary :loading="checking" :disabled="checking" @click="onCheck">Check records</Button>
  </div>
</template>

<style scoped>
.mail-dns-record {
  margin-bottom: 16px;
}

.mail-dns-record-header {
  display: flex;
  gap: 12px;
  font-size: 14px;
  margin-bottom: 4px;
}

.mail-dns-record-type {
  font-weight: bold;
  min-width: 36px;
}

.mail-dns-record-name {
  font-family: monospace;
}

.mail-dns-record-value {
  display: flex;
  align-items: flex-start;
  gap: 6px;
}

.mail-dns-record-value code,
.mail-dns-record-found code {
  flex-grow: 1;
  word-break: break-all;
  font-size: 13px;
}

.mail-dns-record-value code {
  padding: 6px 8px;
  border-radius: 4px;
  background-color: rgba(127, 127, 127, 0.1);
}

.mail-dns-record-found code {
  display: block;
}

.mail-dns-record p {
  margin: 4px 0 0;
  font-size: 13px;
}

.text-success {
  color: var(--pankow-color-success, green);
}
</style>
