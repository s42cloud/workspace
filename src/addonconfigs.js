import apps from './apps.js';

// scimserver.js looks up the app of a SCIM token
async function getAppIdByValue(addonId, namePattern, value) {
    if (addonId !== 'scim') return null;
    return await apps.getIdByScimToken(value);
}

export default {
    getAppIdByValue,
};
