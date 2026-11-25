<script setup>
import { ref, onMounted, inject } from 'vue';
import { useRouter } from 'vue-router';
import { useNotify, Button, ProgressBar, SettingsItem } from '@cloudron/pankow';
import Section from '../components/Section.vue';
import EditableField from '../components/EditableField.vue';
import DomainSetup from '../components/DomainSetup.vue';
import DnsRecords from '../components/DnsRecords.vue';
import MailDnsRecords from '../components/MailDnsRecords.vue';
import { get, post } from '../api.js';

const { notify } = useNotify();
const router = useRouter();
const profile = inject('profile');

const busy = ref(true);
const settings = ref({});
const saving = ref({ name: false, acmeEmail: false });
const changingDomain = ref(false);
const dnsBusy = ref(false);
const dns = ref(null);

async function onCheckDns() {
  dnsBusy.value = true;
  const result = await post('/api/admin/settings/dns_check', { domain: settings.value.domain });
  dnsBusy.value = false;
  if (!result.ok) return notify({ type: 'danger', text: result.message || 'Could not check DNS' });
  dns.value = result.body;
}

async function refresh() {
  const result = await get('/api/admin/settings');
  if (!result.ok) return notify({ type: 'danger', text: result.message || 'Could not load settings' });
  settings.value = result.body;
}

async function onSave(field, path, body) {
  saving.value[field] = true;
  const result = await post(path, body);
  saving.value[field] = false;
  if (!result.ok) return notify({ type: 'danger', text: result.message || 'Could not save' });
  await refresh();
}

onMounted(async function () {
  if (!profile.value.isAtLeastAdmin) return router.replace('/');
  await refresh();
  busy.value = false;
});
</script>

<template>
  <div class="settings-page">
    <Section>
      <template #header-title>
        <span class="settings-page-title">
          <Button tool plain icon="fa-solid fa-arrow-left" :href="'#/settings'" />
          <span>Workspace</span>
        </span>
      </template>

      <ProgressBar v-if="busy" mode="indeterminate" :show-label="false" :slim="true" :show-track="false" />
      <template v-else>
        <SettingsItem>
          <EditableField label="Workspace name" :value="settings.name" :saving="saving.name" required @save="onSave('name', '/api/admin/settings/name', { name: $event })" />
        </SettingsItem>
        <SettingsItem>
          <EditableField label="Let's Encrypt contact email" :value="settings.acmeEmail" :saving="saving.acmeEmail" @save="onSave('acmeEmail', '/api/admin/settings/acme_email', { email: $event })" />
        </SettingsItem>
      </template>
    </Section>

    <Section v-if="!busy" title="Domain">
      <template #header-buttons>
        <Button v-if="!changingDomain" tool outline secondary @click="changingDomain = true">Change domain</Button>
      </template>

      <div v-if="changingDomain">
        <p class="text-danger">Changing the domain restarts all apps and signs everyone out. Passkeys stop working and have to be added again.</p>
        <DomainSetup :current-domain="settings.domain" />
      </div>
      <template v-else>
        <p>Apps run below <b>{{ settings.domain }}</b>.</p>
        <div v-for="cert in settings.certificates" :key="cert.host" class="certificate">
          <span :class="cert.valid ? 'text-success' : 'text-danger'">{{ cert.valid ? 'Valid' : 'Pending' }}</span>
          <span>{{ cert.host }}</span>
          <span class="text-muted">{{ cert.valid ? `until ${cert.validTo}` : 'not issued yet' }}</span>
        </div>
        <div v-if="settings.certificates.some(c => !c.valid)" class="dns-check">
          <p class="text-muted">A pending certificate usually means its name does not point to this server yet.</p>
          <Button tool outline secondary :loading="dnsBusy" :disabled="dnsBusy" @click="onCheckDns">Check DNS</Button>
          <DnsRecords v-if="dns" :dns="dns" />
        </div>
      </template>
    </Section>

    <Section v-if="!busy && settings.domain && !changingDomain" title="Mail">
      <MailDnsRecords />
    </Section>
  </div>
</template>

<style scoped>
.certificate {
  display: flex;
  gap: 12px;
  font-size: 14px;
  margin-bottom: 4px;
}

.dns-check {
  margin-top: 16px;
}

.text-success {
  color: var(--pankow-color-success, green);
}
</style>
