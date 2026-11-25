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
const workspaceName = props.config.name || 'S42';
const submitUrl = props.config.submitUrl || '/';

</script>

<template>
  <PublicPageLayout :footer="props.config.footer || ''" :workspace-name="workspaceName">
    <div>
      <h2>You do not have access</h2>
      <br/>
      <Button :href="submitUrl">Continue</Button>
    </div>
  </PublicPageLayout>
</template>
