<script setup>
import { computed, ref, useTemplateRef } from 'vue';
import { Button, ClipboardAction, Dialog, TextInput, InputGroup, FormGroup } from '@cloudron/pankow';
import { post } from '../api.js';

const props = defineProps({
  dashboardUrl: { type: String, default: '' }
});

const emit = defineEmits([ 'success' ]);

const dialog = useTemplateRef('dialog');
const totpSecret = ref('');
const totpToken = ref('');
const totpQRCode = ref('');
const totpEnableError = ref('');
const backupCodes = ref([]);
const loadingSecret = ref(false);

const showingBackupCodes = computed(() => backupCodes.value.length > 0);
const backupCodesText = computed(() => backupCodes.value.join('\n'));
const dialogDismissable = computed(() => !showingBackupCodes.value);

async function loadTotpSecret() {
  if (totpSecret.value || loadingSecret.value) return;

  loadingSecret.value = true;
  const result = await post('/api/me/totp/secret', {});
  loadingSecret.value = false;

  if (!result.ok) {
    totpEnableError.value = result.message || 'Could not start TOTP setup';
    return;
  }

  totpSecret.value = result.body.secret;
  totpQRCode.value = result.body.qrcode;
}

async function onTotpEnable() {
  const result = await post('/api/me/totp/enable', { totpToken: totpToken.value });
  if (!result.ok) {
    totpToken.value = '';
    totpEnableError.value = result.message || 'Could not enable TOTP';
    return;
  }

  backupCodes.value = result.body.backupCodes || [];
  totpToken.value = '';
  totpEnableError.value = '';

  if (!backupCodes.value.length) {
    emit('success');
    dialog.value.close();
  }
}

function onDownloadBackupCodes() {
  const blob = new Blob([backupCodesText.value + '\n'], { type: 'text/plain' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'cloudron-backup-codes.txt';
  link.click();
  URL.revokeObjectURL(url);
}

function onDialogClose() {
  if (!backupCodes.value.length) return;
  emit('success');
}

function openDashboard() {
  if (!props.dashboardUrl) return;
  window.location.href = props.dashboardUrl;
}

defineExpose({
  async open() {
    totpEnableError.value = '';
    totpToken.value = '';
    totpSecret.value = '';
    totpQRCode.value = '';
    backupCodes.value = [];

    dialog.value.open();
    await loadTotpSecret();
  },
  close() {
    dialog.value.close();
  }
});
</script>

<template>
  <Dialog ref="dialog"
    :title="showingBackupCodes ? 'Backup codes' : 'Enable TOTP'"
    :dismissable="dialogDismissable"
    :reject-label="showingBackupCodes ? 'Close' : ''"
    reject-style="secondary"
    @close="onDialogClose"
  >
    <div>
      <!-- Backup codes (shown once after TOTP enable) -->
      <div v-if="showingBackupCodes">
        <p>Save these codes in a safe place. Each code can be used once if you lose access to your authenticator.</p>
        <div class="backup-codes">
          <div class="backup-codes-header">
            <code>{{ backupCodes[0] }}</code>
            <ClipboardAction class="backup-codes-copy" plain multiline :value="backupCodesText"/>
          </div>
          <code v-for="code in backupCodes.slice(1)" :key="code">{{ code }}</code>
        </div>
        <Button class="backup-codes-download" @click="onDownloadBackupCodes()">Download</Button>
      </div>

      <template v-else>
        <p>
          Use Google Authenticator, FreeOTP or a similar TOTP app to scan the QR code below.
        </p>

        <div class="totp-setup">
          <div v-if="loadingSecret" class="totp-loading">Loading…</div>
          <template v-else>
            <img v-if="totpQRCode" :src="totpQRCode" class="totp-qrcode" alt="TOTP QR code"/>
            <small v-if="totpSecret">{{ totpSecret }} <ClipboardAction plain :value="totpSecret"/></small>
          </template>
        </div>

        <br/>
        <form @submit.prevent="onTotpEnable()">
          <input type="submit" style="display: none;" :disabled="!totpToken"/>
          <FormGroup style="text-align: left;">
            <label for="totpTokenInput">Token</label>
            <InputGroup>
              <TextInput v-model="totpToken" id="totpTokenInput" style="flex-grow: 1;"/>
              <Button @click="onTotpEnable()" :disabled="!totpToken">Enable</Button>
            </InputGroup>
            <div class="error-label" v-if="totpEnableError">{{ totpEnableError }}</div>
          </FormGroup>
        </form>

        <p v-if="props.dashboardUrl" class="passkey-hint">
          Prefer a passkey? Passkeys can only be set up from the Cloudron dashboard.
          <a href="#" @click.prevent="openDashboard">Open the dashboard</a>
        </p>
      </template>
    </div>
  </Dialog>
</template>

<style scoped>
.backup-codes {
  display: flex;
  flex-direction: column;
  gap: 6px;
  background: var(--pankow-color-background, #f3f4f6);
  border-radius: var(--pankow-border-radius, 8px);
  padding: 16px 20px;
  margin: 12px 0 8px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 1.05em;
  line-height: 1.5;
}

.backup-codes-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.backup-codes code {
  background: none;
  padding: 0;
}

.backup-codes-download {
  width: 100%;
  margin-bottom: 4px;
}

.totp-setup {
  text-align: center;
}

.totp-qrcode {
  border-radius: 10px;
  margin-bottom: 10px;
}

.totp-loading {
  color: var(--pankow-color-text-secondary);
  padding: 20px 0;
}

.passkey-hint {
  text-align: center;
  margin-top: 15px;
  font-size: 13px;
}
</style>
