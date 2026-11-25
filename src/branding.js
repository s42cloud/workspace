import settings from './settings.js';

async function getWorkspaceName() {
    return await settings.get(settings.WORKSPACE_NAME_KEY);
}

async function renderFooter() {
    return '';
}

function getCustomCssUrl() {
    return '';
}

export default {
    getWorkspaceName,
    renderFooter,
    getCustomCssUrl,
};
