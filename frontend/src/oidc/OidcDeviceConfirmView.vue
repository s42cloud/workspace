<script setup>

// keep this to load pankow Button css
// eslint-disable-next-line no-unused-vars
import { Button } from '@cloudron/pankow';

import PublicPageLayout from './PublicPageLayout.vue';

const props = defineProps({
  config: {
    type: Object,
    default: () => ({})
  }
});

// coming from oidc_device_confirm.html server-side rendered
const clientName = props.config.clientName || '';
const userCode = props.config.userCode || '';
const form = props.config.form || '';

</script>

<template>
  <PublicPageLayout>
    <div>
      <h2>Authorize {{ clientName }}</h2>
      <p>Verify the code below</p>
      <div class="user-code">{{ userCode }}</div>
      <p class="code-hint">If you did not initiate this action or the code does not match, please close this window or cancel.</p>

      <!--
        OIDC device flow form fragment comes from src/oidc/device.js on the server.
        Keep this as v-unsafe-html for now; follow-up is to switch to a constrained allowlist sanitizer.
      -->
      <div v-unsafe-html="form"></div>

      <button class="pankow-button" type="submit" form="op.deviceConfirmForm">Continue</button>
      <button type="submit" form="op.deviceConfirmForm" value="yes" name="abort" class="cancel-button">Cancel</button>
    </div>
  </PublicPageLayout>
</template>

<style scoped>

p {
  padding: 10px 0;
}

.user-code {
  font-size: 26px;
  font-family: monospace;
}

.code-hint {
  font-size: 12px;
}

.cancel-button {
  margin-left: 15px;
  background: none;
  border: none;
  padding: 0;
  cursor: pointer;
  font-size: 12px;
  color: var(--pankow-color-dark);
}

.cancel-button:hover {
  color: var(--pankow-color-primary-hover);
}

@media (max-width: 576px), (hover: none) and (pointer: coarse) {
  .user-code {
    font-size: 34px;
    line-height: 1.2;
    letter-spacing: 2px;
  }

  .code-hint {
    font-size: 14px;
    line-height: 1.5;
  }

  .cancel-button {
    display: block;
    width: 100%;
    min-height: 44px;
    margin: 8px 0 0;
    padding: 10px;
    font-size: 15px;
  }
}

</style>
