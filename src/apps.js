import * as cloudron from './cloudron.js';

const HUB_MANIFEST_ID = 'io.cloudron.hub';
const TASK_CONCURRENCY = 5;

function normalizeApp(app) {
    const manifest = app.manifest || {};

    return {
        id: app.id,
        kind: 'app',
        type: 'app',
        appStoreId: app.appStoreId || manifest.id || '',
        label: app.label || '',
        name: app.label || manifest.title || app.fqdn || app.id,
        description: manifest.tagline || '',
        fqdn: app.fqdn || '',
        location: app.fqdn ? `https://${app.fqdn}/` : '',
        iconUrl: `/api/apps/${encodeURIComponent(app.id)}/icon`,
        installationState: app.installationState || '',
        runState: app.runState || '',
        health: app.health || '',
        debugMode: app.debugMode || null,
        error: app.error && app.error.message ? { message: app.error.message } : null,
        taskId: app.taskId || null,
        accessLevel: app.accessLevel || '',
        sso: !!app.sso,
        manifest: { id: manifest.id || '', title: manifest.title || '', addons: manifest.addons || {} },
        progress: 0,
        message: '',
        taskType: '',
        taskMinutesActive: 0
    };
}

function normalizeApplink(link) {
    return {
        id: link.id,
        kind: 'link',
        type: 'link',
        appStoreId: '',
        label: link.label || '',
        name: link.label || link.upstreamUri || link.id,
        description: '',
        fqdn: link.upstreamUri || '',
        location: link.upstreamUri || '',
        iconUrl: `/api/applinks/${encodeURIComponent(link.id)}/icon`,
        installationState: 'installed',
        runState: 'running',
        health: 'healthy',
        error: null,
        taskId: null,
        accessLevel: '',
        sso: false,
        manifest: { id: '', title: '', addons: {} },
        progress: 0,
        message: '',
        taskType: '',
        taskMinutesActive: 0
    };
}

function canReadTask(app) {
    return app.accessLevel === 'operator' || app.accessLevel === 'admin';
}

async function attachTask(token, app) {
    if (!app.taskId || !canReadTask(app)) return;

    try {
        const task = await cloudron.requestJson(`/api/v1/apps/${encodeURIComponent(app.id)}/task`, token);
        if (!task) return;

        app.progress = task.percent || 0;
        app.message = task.message || '';
        app.taskType = task.type || '';
        app.taskMinutesActive = task.creationTime ? Math.max(0, (Date.now() - new Date(task.creationTime).getTime()) / 60000) : 0;
    } catch (error) {
        if (error.status !== 403) console.error(`Failed to get task for app ${app.id}:`, error);
    }
}

async function attachTasks(token, apps) {
    const pending = apps.filter(app => app.taskId && canReadTask(app));
    let cursor = 0;

    async function worker() {
        while (cursor < pending.length) {
            const app = pending[cursor++];
            await attachTask(token, app);
        }
    }

    await Promise.all(Array.from({ length: Math.min(TASK_CONCURRENCY, pending.length) }, worker));
}

export async function listApps(user) {
    if (!cloudron.isConfigured() || !user?.accessToken) return [];

    const token = await cloudron.dashboardToken(user);
    const [apps, links] = await Promise.all([
        cloudron.requestJson('/api/v1/apps', token),
        cloudron.requestJson('/api/v1/applinks', token)
    ]);

    const installed = (apps?.apps || [])
        .filter((app) => app.manifest?.id !== HUB_MANIFEST_ID && app.appStoreId !== HUB_MANIFEST_ID)
        .map(normalizeApp);
    const applinks = (links?.applinks || []).map(normalizeApplink);

    await attachTasks(token, installed);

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
