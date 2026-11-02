import * as tegel from '@cloudron/tegel';

const API_ORIGIN = process.env.CLOUDRON_API_ORIGIN || '';
const FETCH_TIMEOUT_MS = 30_000;
const DASHBOARD_SCOPE = 'profile apps admin';

export function isConfigured() {
    return !!API_ORIGIN;
}

export function dashboardUrl() {
    return API_ORIGIN;
}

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

export async function dashboardToken(user) {
    if (!isConfigured()) throw httpError(400, 'Cloudron API is not configured. Set CLOUDRON_API_ORIGIN.');
    if (!user?.accessToken) throw httpError(400, 'User has no access token');

    return await tegel.tokenForUser(user, 'dashboard', { scope: DASHBOARD_SCOPE });
}

async function send(path, token, { method = 'GET', json, form, accept } = {}) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);

    const headers = {
        Accept: accept || 'application/json',
        Authorization: `Bearer ${token}`
    };

    let body;
    if (form !== undefined) {
        body = form;
    } else if (json !== undefined) {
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
    return res;
}

export async function requestJson(path, token, options) {
    const res = await send(path, token, options);
    if (res.status === 204) return null;

    const contentType = res.headers.get('Content-Type') || '';
    if (contentType.indexOf('application/json') !== -1) return await res.json();
    return null;
}

export async function requestBytes(path, token, accept) {
    const res = await send(path, token, { accept: accept || '*/*' });
    if (res.status === 204) return null;

    return {
        buffer: Buffer.from(await res.arrayBuffer()),
        contentType: res.headers.get('Content-Type') || 'application/octet-stream'
    };
}
