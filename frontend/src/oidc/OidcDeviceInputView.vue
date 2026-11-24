<script setup>

import PublicPageLayout from './PublicPageLayout.vue';

const props = defineProps({
  config: {
    type: Object,
    default: () => ({})
  }
});

// coming from oidc_device_input.html server-side rendered
const message = props.config.message || '';
const form = props.config.form || '';

</script>

<template>
  <PublicPageLayout>
    <div>
      <h2>Authorization canceled</h2>

<!-- in theory one can enter the code manually there, but we don't support this right now
      <div v-safe-html="message"></div>
      <div v-safe-html="form"></div>
      <button type="submit" form="op.deviceInputForm">Continue</button>
-->
    </div>
  </PublicPageLayout>
</template>

<style scoped>
</style>
