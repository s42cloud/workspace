import settings from './settings.js';

async function getCloudronName() {
    return await settings.get(settings.WORKSPACE_NAME_KEY);
}

async function renderFooter() {
    return '';
}

function getCustomCssUrl() {
    return '';
}

export default {
    getCloudronName,
    renderFooter,
    getCustomCssUrl,
};
