import { Readable } from 'node:stream';
import * as tegel from '@cloudron/tegel';

const API_ORIGIN = process.env.CLOUDRON_API_ORIGIN || '';
const FETCH_TIMEOUT_MS = 30_000;
const DASHBOARD_SCOPE = 'profile apps admin';
const PROXY_REQUEST_HEADERS = [ 'accept', 'content-type', 'content-length', 'range', 'if-none-match', 'if-modified-since' ];
const PROXY_RESPONSE_HEADERS = [ 'content-type', 'content-length', 'content-disposition', 'content-range', 'accept-ranges', 'cache-control', 'etag', 'last-modified' ];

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

// forwards a request of the browser for /api/v1/* to the Cloudron API as req.user. The box checks the scope and
// role of the token on every route. Bodies are streamed both ways for uploads, downloads and event streams.
export async function proxy(req, res) {
    const token = await dashboardToken(req.user);

    const url = new URL(req.originalUrl, API_ORIGIN);
    url.searchParams.delete('access_token');

    const headers = { Authorization: `Bearer ${token}` };
    for (const name of PROXY_REQUEST_HEADERS) {
        if (req.get(name)) headers[name] = req.get(name);
    }

    let body;
    if (req.method !== 'GET' && req.method !== 'HEAD') {
        if (req.body === undefined) {
            body = req;
        } else { // already read by express.json()
            body = JSON.stringify(req.body);
            delete headers['content-length'];
        }
    }

    const ctrl = new AbortController();
    res.on('close', () => ctrl.abort()); // the browser went away, for example a closed event stream

    const response = await fetch(url, { method: req.method, headers, body, duplex: 'half', redirect: 'manual', signal: ctrl.signal });

    res.status(response.status);
    for (const name of PROXY_RESPONSE_HEADERS) {
        const value = response.headers.get(name);
        if (value) res.set(name, value);
    }
    if (response.headers.get('content-encoding')) res.removeHeader('content-length'); // fetch() decompresses

    if (!response.body) return res.end();
    Readable.fromWeb(response.body).on('error', () => res.destroy()).pipe(res);
}

export async function requestBytes(path, token, accept) {
    const res = await send(path, token, { accept: accept || '*/*' });
    if (res.status === 204) return null;

    return {
        buffer: Buffer.from(await res.arrayBuffer()),
        contentType: res.headers.get('Content-Type') || 'application/octet-stream'
    };
}
