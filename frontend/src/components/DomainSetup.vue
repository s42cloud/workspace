<script setup>
import { computed, onUnmounted, ref } from 'vue';
import { Button, FormGroup, TextInput } from '@cloudron/pankow';
import { get, post } from '../api.js';

// Asks for the domain, shows the DNS record to create, checks it and applies the domain. Then it waits until the
// certificate of hub.<domain> is issued and opens the hub there, signed in with the one-time token.

const props = defineProps({
  currentDomain: { type: String, default: '' }
});

const domain = ref(props.currentDomain);
const checking = ref(false);
const applying = ref(false);
const dns = ref(null);
const errorMessage = ref('');
const waitingFor = ref('');
let timer = null;

const serverIp = window.location.hostname;
const serverIsIp = /^\d+\.\d+\.\d+\.\d+$/.test(serverIp);
const normalized = computed(() => domain.value.trim().toLowerCase().replace(/\.$/, ''));
const dnsOk = computed(() => dns.value && dns.value.hub.ok && dns.value.wildcard.ok);

async function onCheck() {
  checking.value = true;
  errorMessage.value = '';
  const result = await post('/api/admin/settings/dns_check', { domain: normalized.value });
  checking.value = false;
  if (!result.ok) {
    dns.value = null;
    errorMessage.value = result.message || 'Could not check DNS';
    return;
  }
  dns.value = result.body;
}

async function waitForCertificate(loginUrl) {
  const result = await get('/api/setup/certificate');
  if (result.ok && result.body.ready) {
    window.location.href = loginUrl;
    return;
  }
  timer = setTimeout(() => waitForCertificate(loginUrl), 3000);
}

async function onApply() {
  applying.value = true;
  errorMessage.value = '';
  const result = await post('/api/admin/settings/domain', { domain: normalized.value });
  if (!result.ok) {
    applying.value = false;
    errorMessage.value = result.message || 'Could not set the domain';
    return;
  }

  waitingFor.value = result.body.hubOrigin;
  waitForCertificate(result.body.loginUrl);
}

onUnmounted(() => clearTimeout(timer));
</script>

<template>
  <div class="domain-setup">
    <div v-if="waitingFor">
      <p>Getting certificates from Let's Encrypt. This takes a minute.</p>
      <p class="text-muted">You will be taken to <b>{{ waitingFor }}</b> once it is ready. If it takes longer, check that port 80 and 443 of this server are reachable from the internet.</p>
    </div>

    <form v-else @submit.prevent="onCheck">
      <p>
        Every app runs on its own subdomain, the hub on <b>hub.{{ normalized || 'example.com' }}</b>.
        Create a wildcard DNS record at your DNS provider:
      </p>
      <table class="dns-record">
        <tbody>
          <tr><th>Type</th><th>Name</th><th>Value</th></tr>
          <tr><td>A</td><td>*.{{ normalized || 'example.com' }}</td><td>{{ serverIsIp ? serverIp : 'the IP of this server' }}</td></tr>
        </tbody>
      </table>

      <FormGroup>
        <label for="domainInput">Domain</label>
        <TextInput id="domainInput" v-model="domain" placeholder="example.com" required :disabled="applying" />
      </FormGroup>

      <div v-if="errorMessage" class="error-label">{{ errorMessage }}</div>

      <div v-if="dns" class="dns-result">
        <div :class="dns.hub.ok ? 'text-success' : 'text-danger'">{{ dns.hub.name }}: {{ dns.hub.addresses.join(', ') || 'no A record' }}</div>
        <div :class="dns.wildcard.ok ? 'text-success' : 'text-danger'">{{ dns.wildcard.name }}: {{ dns.wildcard.addresses.join(', ') || 'no A record' }}</div>
        <div v-if="!dnsOk" class="text-muted">DNS changes can take a while. Check again, or continue anyway if you know the records are right.</div>
      </div>

      <div class="domain-actions">
        <Button secondary outline :loading="checking" :disabled="checking || applying || !normalized" @click="onCheck">Check DNS</Button>
        <Button v-if="dns" :loading="applying" :disabled="applying" @click="onApply">{{ dnsOk ? 'Use this domain' : 'Use it anyway' }}</Button>
      </div>
    </form>
  </div>
</template>

<style scoped>
.dns-record {
  border-collapse: collapse;
  margin: 12px 0 20px;
  font-family: monospace;
}

.dns-record th,
.dns-record td {
  text-align: left;
  padding: 4px 16px 4px 0;
}

.dns-result {
  margin: 12px 0;
  font-family: monospace;
}

.domain-actions {
  display: flex;
  gap: 8px;
  margin-top: 16px;
}

.text-success {
  color: var(--pankow-color-success, green);
}
</style>
