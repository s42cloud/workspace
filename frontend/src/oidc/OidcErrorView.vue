<script setup>

import { Button } from '@cloudron/pankow';
import PublicPageLayout from './PublicPageLayout.vue';

const props = defineProps({
  config: {
    type: Object,
    default: () => ({})
  }
});

// coming from oidc_error.html server-side rendered
const name = props.config.name || 'S42';
const workspaceName = props.config.name || 'S42';
const iconUrl = props.config.iconUrl || '';
const errorMessage = props.config.errorMessage || '';

</script>

<template>
  <PublicPageLayout :footer="props.config.footer || ''" :icon-url="iconUrl" :workspace-name="workspaceName">
    <div class="oidc-message">
      <h2>{{ name }} OpenID Error</h2>
      <div class="error-message">{{ errorMessage }}</div>
      <br/>
      <Button href="/">Back to login</Button>
    </div>
  </PublicPageLayout>
</template>

<style scoped>

.oidc-message {
  max-width: 300px;
}

.error-message {
  overflow-wrap: anywhere;
  line-height: 1.45;
}

@media (max-width: 576px), (hover: none) and (pointer: coarse) {
  .oidc-message {
    max-width: 100%;
  }
}

</style>
