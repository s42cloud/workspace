import * as cloudron from './cloudron.js';

const HUB_MANIFEST_ID = 'io.cloudron.hub';

function normalizeApp(app) {
    const manifest = app.manifest || {};

    return {
        id: app.id,
        kind: 'app',
        appStoreId: app.appStoreId || manifest.id || '',
        name: app.label || manifest.title || app.fqdn || app.id,
        description: manifest.tagline || '',
        location: app.fqdn ? `https://${app.fqdn}/` : '',
        iconUrl: `/api/apps/${encodeURIComponent(app.id)}/icon`,
        runState: app.runState || '',
        health: app.health || ''
    };
}

function normalizeApplink(link) {
    return {
        id: link.id,
        kind: 'link',
        appStoreId: '',
        name: link.label || link.upstreamUri || link.id,
        description: '',
        location: link.upstreamUri || '',
        iconUrl: `/api/applinks/${encodeURIComponent(link.id)}/icon`,
        runState: '',
        health: ''
    };
}

export async function listApps(user) {
    if (!cloudron.isConfigured() || !user?.accessToken) return [];

    const token = await cloudron.dashboardToken(user);
    const [apps, links] = await Promise.all([
        cloudron.requestJson('/api/v1/apps', token),
        cloudron.requestJson('/api/v1/applinks', token)
    ]);

    const installed = (apps.apps || [])
        .filter((app) => app.manifest?.id !== HUB_MANIFEST_ID && app.appStoreId !== HUB_MANIFEST_ID)
        .map(normalizeApp);
    const applinks = (links.applinks || []).map(normalizeApplink);

    return installed.concat(applinks);
}

export async function getAppIcon(user, id) {
    const token = await cloudron.dashboardToken(user);
    return await cloudron.requestBytes(`/api/v1/apps/${encodeURIComponent(id)}/icon`, token, 'image/*');
}

export async function getApplinkIcon(user, id) {
    const token = await cloudron.dashboardToken(user);
    return await cloudron.requestBytes(`/api/v1/applinks/${encodeURIComponent(id)}/icon`, token, 'image/*');
}
