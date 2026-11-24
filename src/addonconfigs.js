import apps from './apps.js';

// the box keeps addon env in a table. scimserver.js only looks up the app of a SCIM token
async function getAppIdByValue(addonId, namePattern, value) {
    if (addonId !== 'scim') return null;
    return await apps.getIdByScimToken(value);
}

export default {
    getAppIdByValue,
};
