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
const cloudronName = props.config.name || 's42';
const submitUrl = props.config.submitUrl || '/';

</script>

<template>
  <PublicPageLayout :footer="props.config.footer || ''" :cloudron-name="cloudronName">
    <div>
      <h2>You do not have access</h2>
      <br/>
      <Button :href="submitUrl">Continue</Button>
    </div>
  </PublicPageLayout>
</template>
