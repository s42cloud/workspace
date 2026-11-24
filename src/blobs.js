import settings from './settings.js';

// the box stores keys as blobs. here they are settings rows with a blob_ prefix
const OIDC_KEY_EDDSA = 'oidc_key_eddsa';
const OIDC_KEY_RS256 = 'oidc_key_rs256';

async function getString(id) {
    return await settings.get(`blob_${id}`);
}

async function setString(id, value) {
    await settings.set(`blob_${id}`, value);
}

export default {
    getString,
    setString,
    OIDC_KEY_EDDSA,
    OIDC_KEY_RS256,
};
