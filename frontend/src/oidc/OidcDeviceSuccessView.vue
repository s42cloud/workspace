<script setup>

import PublicPageLayout from './PublicPageLayout.vue';

const props = defineProps({
  config: {
    type: Object,
    default: () => ({})
  }
});

// coming from oidc_device_success.html server-side rendered (optional)
const workspaceName = props.config.name || 'S42';

</script>

<template>
  <PublicPageLayout :workspace-name="workspaceName">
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
