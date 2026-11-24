<script setup>

import PublicPageLayout from './PublicPageLayout.vue';

const props = defineProps({
  config: {
    type: Object,
    default: () => ({})
  }
});

// coming from oidc_device_success.html server-side rendered (optional)
const cloudronName = props.config.name || 's42';

</script>

<template>
  <PublicPageLayout :cloudron-name="cloudronName">
    <div class="oidc-message">
      <h2>Success</h2>
      <p>Your device has been authorized. You can close this window.</p>
    </div>
  </PublicPageLayout>
</template>

<style scoped>

.oidc-message {
  max-width: 300px;
}

@media (max-width: 576px), (hover: none) and (pointer: coarse) {
  .oidc-message {
    max-width: 100%;
  }
}

</style>
