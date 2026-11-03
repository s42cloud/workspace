const API_ORIGIN = process.env.CLOUDRON_API_ORIGIN || '';
const FETCH_TIMEOUT_MS = 30_000;

const SETUP_APPS = [
    { appStoreId: 'io.cloudron.mail', subdomain: 'mail', title: 'Mail' },
    { appStoreId: 'io.cloudron.cubby', subdomain: 'drive', title: 'Drive' },
    { appStoreId: 'com.eurooffice.cloudronapp', subdomain: 'office', title: 'Office' },
    { appStoreId: 'io.cloudron.calendar', subdomain: 'calendar', title: 'Calendar' },
    { appStoreId: 'io.cloudron.contacts', subdomain: 'contacts', title: 'Contacts' },
    { appStoreId: 'io.cloudron.openvpn', subdomain: 'vpn', title: 'VPN' },
    { appStoreId: 'io.cloudron.chat', subdomain: 'chat', title: 'Chat' },
    { appStoreId: 'io.cloudron.collab', subdomain: 'collab', title: 'Collab' },
    { appStoreId: 'io.cloudron.meet', subdomain: 'meet', title: 'Meet' }
];

function httpError(status, message) {
    const error = new Error(message);
    error.status = status;
    return error;
}

async function readError(res) {
    const error = httpError(res.status, `Cloudron API returned HTTP ${res.status}`);
    try {
        const data = await res.json();
        error.message = data.message || data.error || error.message;
    } catch (e) {
        // ignore non-JSON error bodies
    }
    return error;
}

function domainFromAdminFqdn(fqdn) {
    if (typeof fqdn !== 'string' || !fqdn) return '';
    const dot = fqdn.indexOf('.');
    return dot === -1 ? fqdn : fqdn.slice(dot + 1);
}

export function isConfigured() {
    return !!API_ORIGIN;
}

async function requestJson(path, { method = 'GET', json } = {}) {
    if (!isConfigured()) throw httpError(400, 'Cloudron API is not configured. Set CLOUDRON_API_ORIGIN.');

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
    const headers = { Accept: 'application/json' };
    let body;
    if (json !== undefined) {
        headers['Content-Type'] = 'application/json';
        body = JSON.stringify(json);
    }

    let res;
    try {
        res = await fetch(new URL(path, API_ORIGIN).toString(), { method, signal: ctrl.signal, headers, body });
    } finally {
        clearTimeout(timer);
    }

    if (!res.ok) throw await readError(res);
    if (res.status === 204) return null;
    return await res.json();
}

export async function getStatus() {
    if (!isConfigured()) return { configured: false };

    const status = await requestJson('/api/v1/provision/status');
    return {
        configured: true,
        activated: !!status.activated,
        domain: domainFromAdminFqdn(status.adminFqdn),
        setup: status.setup || { active: false, message: '', errorMessage: null },
        workspace: status.workspace || { active: false, message: '', errorMessage: null },
        apps: SETUP_APPS
    };
}

export async function submit(body) {
    return await requestJson('/api/v1/provision/workspace', { method: 'POST', json: body });
}
