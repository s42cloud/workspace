<script setup>
// the result of /api/admin/settings/dns_check: the wildcard and every name the workspace needs
defineProps({
  dns: { type: Object, required: true }
});

function expected(dns) {
  return dns.expectedIp || dns.wildcard.addresses.join(', ') || 'this server';
}
</script>

<template>
  <div class="dns-records">
    <div v-for="record in [ dns.wildcard, ...dns.records ]" :key="record.name" :class="record.ok ? 'text-success' : 'text-danger'">
      {{ record.name }}: {{ record.addresses.join(', ') || 'no A record' }}
    </div>
    <p v-if="dns.records.some(r => r.addresses.length && !r.ok)" class="text-danger">
      Some names point elsewhere than {{ expected(dns) }}. They have their own DNS records, which win over the wildcard.
      Remove those records at your DNS provider, the certificates for them cannot be issued until then.
    </p>
  </div>
</template>

<style scoped>
.dns-records {
  font-family: monospace;
}

.dns-records p {
  font-family: var(--pankow-font-family, inherit);
}

.text-success {
  color: var(--pankow-color-success, green);
}
</style>
