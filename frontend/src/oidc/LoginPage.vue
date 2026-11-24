<script setup>

import { ref, onMounted } from 'vue';
import { Button, PasswordInput, TextInput, fetcher, FormGroup } from '@cloudron/pankow';
import { startAuthentication } from '@simplewebauthn/browser';
import PublicPageLayout from './PublicPageLayout.vue';

const props = defineProps({
  config: {
    type: Object,
    default: () => ({})
  }
});

const ready = ref(false);
const busy = ref(false);
const passwordError = ref(null);
const totpError = ref(null);
const passkeyError = ref(null);
const internalError = ref(null);
const oidcError = ref('');
const username = ref('');
const password = ref('');
const totpToken = ref('');
const passkeyOptions = ref(null);
const totpRequired = ref(false);
const twoFARequired = ref(false);

// coming from oidc_login.html template
const name = props.config.name || '';
const note = props.config.note || '';
const iconUrl = props.config.iconUrl || '';
const footer = props.config.footer || '';
const submitUrl = props.config.submitUrl || '';
const passkeyAuthOptionsUrl = props.config.passkeyAuthOptionsUrl || '';
const passkeyLoginUrl = props.config.passkeyLoginUrl || '';

async function onSubmit() {
  busy.value = true;
  passwordError.value = false;
  totpError.value = false;
  passkeyError.value = false;
  internalError.value = false;
  oidcError.value = '';

  const body = {
    username: username.value,
    password: password.value,
    totpToken: totpToken.value
  };

  try {
    const res = await fetcher.post(submitUrl, body);
    if (res.status === 410) {
      // the oidc login session is old
      window.location.reload();
    } else if (res.status === 401) {
      // Authentication failed (wrong password, invalid TOTP, or invalid passkey)
      if (res.body.message && res.body.message.indexOf('passkey') !== -1) {
        passkeyError.value = true;
      } else if (res.body.message && res.body.message.indexOf('totpToken') !== -1) {
        totpError.value = true;
      } else {
        password.value = '';
        passwordError.value = true;
        setTimeout(() => document.getElementById('inputPassword')?.focus(), 0);
      }
    } else if (res.status === 200) {
      // Check if 2FA is required
      if (res.body.twoFactorRequired) {
        twoFARequired.value = true;
        passkeyOptions.value = res.body.passkeyOptions || null;
        totpRequired.value = !!res.body.totpRequired;
        totpToken.value = '';

        if (totpRequired.value) setTimeout(() => document.getElementById('inputTotpToken')?.focus(), 0);
      } else if (res.body.redirectTo) {
        window.location.replace(res.body.redirectTo);
        return;
      } else {
        console.error('login success but missing redirectTo in data:', res.body);
        internalError.value = true;
      }
    } else if (res.status >= 400 && res.status < 500) {
      oidcError.value = 'OpenID Error: ' + (res.body.message || '') + '. Will reload in 5 seconds';
      setTimeout(() => window.location.replace('/'), 5000);
    } else {
      internalError.value = true;
    }
  } catch (error) {
    internalError.value = true;
    console.error(error);
  }

  busy.value = false;
}

async function onUsePasskey() {
  if (!passkeyOptions.value) return;

  busy.value = true;
  passkeyError.value = false;
  totpError.value = false;
  internalError.value = false;

  try {
    // Start WebAuthn authentication ceremony
    const credential = await startAuthentication({ optionsJSON: JSON.parse(JSON.stringify(passkeyOptions.value)) });

    // Submit with passkey response
    const body = {
      username: username.value,
      password: password.value,
      passkeyResponse: credential
    };

    const res = await fetcher.post(submitUrl, body);

    if (res.status === 200 && res.body.redirectTo) {
      window.location.replace(res.body.redirectTo);
      return;
    } else if (res.status === 401) {
      passkeyError.value = true;
    } else {
      internalError.value = true;
    }
  } catch (error) {
    console.error('Passkey authentication failed', error);
    passkeyError.value = true;
  }

  busy.value = false;
}

async function onLoginWithPasskey() {
  busy.value = true;
  passkeyError.value = false;
  internalError.value = false;

  try {
    const optionsRes = await fetcher.post(passkeyAuthOptionsUrl, {});
    if (optionsRes.status !== 200) {
      internalError.value = true;
      busy.value = false;
      return;
    }

    const credential = await startAuthentication({ optionsJSON: optionsRes.body });

    const res = await fetcher.post(passkeyLoginUrl, { passkeyResponse: credential });

    if (res.status === 200 && res.body.redirectTo) {
      window.location.replace(res.body.redirectTo);
      return;
    } else if (res.status === 401) {
      passkeyError.value = true;
    } else {
      internalError.value = true;
    }
  } catch (error) {
    if (error.name !== 'NotAllowedError') {
      console.error('Passkey login failed', error);
      passkeyError.value = true;
    }
  }

  busy.value = false;
}

onMounted(async () => {
  // placed optionally in local storage by setupaccount.js
  const autoLoginToken = localStorage.cloudronFirstTimeToken;
  if (autoLoginToken) {
    localStorage.removeItem('cloudronFirstTimeToken');
    try {
      const res = await fetcher.post(submitUrl, { autoLoginToken });
      window.location.replace(res.body.redirectTo || '/');
      return;
    } catch (error) {
      console.error('Failed to use autologin token', error);
    }
  }

  ready.value = true;
});

</script>

<template>
  <PublicPageLayout v-show="ready" :footer="footer" :icon-url="iconUrl" :cloudron-name="name">
      <div>
        <h2>{{ twoFARequired ? 'Two-factor authentication' : 'Log in' }}</h2>
        <p style="margin-bottom: 8px">{{ note }}</p>

        <form @submit.prevent="onSubmit" v-if="!twoFARequired">
          <fieldset :disabled="busy">
            <input type="submit" style="display: none;"/>

            <FormGroup>
              <label for="inputUsername">Username or email</label>
              <TextInput id="inputUsername" v-model="username" autofocus required/>
            </FormGroup>

            <FormGroup>
              <div class="password-label-row">
                <label for="inputPassword">Password</label>
              </div>
              <PasswordInput id="inputPassword" v-model="password" required/>
            </FormGroup>

            <div class="error-label" v-if="passwordError">Incorrect username or password</div>
            <div class="error-label" v-if="internalError">Internal error, try again later</div>
            <div class="error-label" v-if="oidcError">{{ oidcError }}</div>
          </fieldset>

          <div class="actions">
            <Button id="loginSubmitButton" @click="onSubmit" :disabled="busy || (!username || !password)" :loading="busy">Log in</Button>
            <a href="#" @click.prevent="onLoginWithPasskey" tabindex="-1">Log in with a passkey</a>
          </div>
          <div class="error-label" v-if="passkeyError">Failed to login with passkey</div>
        </form>

        <form @submit.prevent="onSubmit" v-if="twoFARequired" autocomplete="off">
          <fieldset :disabled="busy">
            <input type="submit" style="display: none;"/>

            <div v-if="passkeyOptions">
              <Button id="passkeyButton" @click="onUsePasskey" :disabled="busy">Use passkey</Button>
              <div class="error-label" v-if="passkeyError">Failed to login with passkey</div>
            </div>

            <div v-if="totpRequired">
              <FormGroup :has-error="totpError">
                <label for="inputTotpToken">TOTP token</label>
                <TextInput id="inputTotpToken" v-model="totpToken"/>
                <small class="helper-text">You can also enter a backup code</small>
              </FormGroup>

              <div class="error-label" v-if="totpError">TOTP token is invalid</div>

              <div class="actions">
                <Button id="totpTokenSubmitButton" @click="onSubmit" :disabled="busy || !totpToken" :loading="busy">Log in</Button>
              </div>
            </div>
          </fieldset>
        </form>
      </div>
  </PublicPageLayout>
</template>

<style scoped>

.actions {
  margin-top: 12px;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
}

.actions a {
  margin-top: 12px;
  font-size: 0.9em;
}

.password-label-row {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
}

.reset-password-link {
  font-size: 0.85em;
}

@media (max-width: 576px) {
  .actions {
    align-items: unset;
  }
}

@media (max-width: 576px), (hover: none) and (pointer: coarse) {
  .password-label-row {
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
  }

  .reset-password-link,
  .actions a {
    min-height: 44px;
    display: inline-flex;
    align-items: center;
    font-size: 15px;
  }
}

</style>
