import assert from 'node:assert';
import crypto from 'node:crypto';
import { issuer } from './provider.js';
import logger from '../logger.js';
import safe from '@cloudron/safetydance';
import settings from '../settings.js';
import { sessions } from './records.js';
import users from '../users.js';
import util from './util.js';

const { log } = logger('oidc/session');

// Browser state of the provider. The cookies are the ones oidc-provider used, so existing logins keep working:
// each cookie has a companion "<name>.sig" cookie with a keygrip (HMAC-SHA1, base64url) signature of "<name>=<value>".
const COOKIES = Object.freeze({
    SESSION: '_session', // id of the Session record. path=/
    INTERACTION: '_interaction', // uid of the Interaction record. path=/openid/interaction/<uid>
    RESUME: '_interaction_resume', // uid of the Interaction record. path=/openid/auth/<uid>
});

let gCookieSecret = null;

async function load() {
    let secret = await settings.get(settings.OIDC_COOKIE_SECRET_KEY);
    if (!secret) {
        log('Generating new cookie secret');
        secret = crypto.randomBytes(256).toString('base64');
        await settings.set(settings.OIDC_COOKIE_SECRET_KEY, secret);
    }
    gCookieSecret = secret;
}

function unload() {
    gCookieSecret = null;
}

function cookieSecret() {
    assert(gCookieSecret, 'OIDC cookie secret is not loaded');
    return gCookieSecret;
}

function sign(name, value) {
    assert.strictEqual(typeof name, 'string');
    assert.strictEqual(typeof value, 'string');

    return crypto.createHmac('sha1', cookieSecret()).update(`${name}=${value}`).digest('base64url');
}

function verify(name, value, signature) {
    if (typeof signature !== 'string') return false;

    const expected = Buffer.from(sign(name, value));
    const actual = Buffer.from(signature);
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

function parseCookieHeader(header) {
    const cookies = new Map();
    if (typeof header !== 'string') return cookies;

    for (const part of header.split(';')) {
        const index = part.indexOf('=');
        if (index === -1) continue;
        const name = part.slice(0, index).trim();
        if (!name || cookies.has(name)) continue; // the first one is the most specific path
        const value = part.slice(index + 1).trim();
        cookies.set(name, safe(() => decodeURIComponent(value)) ?? value);
    }

    return cookies;
}

// returns the value of a signed cookie or null if missing or the signature does not match
function getSignedCookie(req, name) {
    assert.strictEqual(typeof req, 'object');
    assert.strictEqual(typeof name, 'string');

    const cookies = parseCookieHeader(req.headers.cookie);
    const value = cookies.get(name);
    if (!value) return null;

    return verify(name, value, cookies.get(`${name}.sig`)) ? value : null;
}

function serializeCookie(name, value, { path, expires }) {
    // values are base64url ids, so they need no encoding
    return `${name}=${value}; path=${path}; expires=${expires.toUTCString()}; samesite=lax; secure; httponly`;
}

function setSignedCookie(res, name, value, { path, expires }) {
    assert.strictEqual(typeof res, 'object');
    assert.strictEqual(typeof name, 'string');
    assert.strictEqual(typeof value, 'string');
    assert.strictEqual(typeof path, 'string');
    assert(expires instanceof Date);

    res.append('set-cookie', serializeCookie(name, value, { path, expires }));
    res.append('set-cookie', serializeCookie(`${name}.sig`, sign(name, value), { path, expires }));
}

function clearSignedCookie(res, name, { path }) {
    assert.strictEqual(typeof res, 'object');
    assert.strictEqual(typeof name, 'string');
    assert.strictEqual(typeof path, 'string');

    const expires = new Date(0);
    res.append('set-cookie', serializeCookie(name, '', { path, expires }));
    res.append('set-cookie', serializeCookie(`${name}.sig`, '', { path, expires }));
}

// returns the session payload if it exists, has not expired and the user can still log in. null otherwise
async function findSession(id) {
    assert.strictEqual(typeof id, 'string');

    const payload = await sessions.get(id);
    if (!payload) return null;

    if (payload.accountId) {
        const user = await users.getByUsername(payload.accountId);
        if (!user || !user.active) return null;
    }

    return payload;
}

// returns { id, payload } of the session of the browser or null
async function getSession(req) {
    assert.strictEqual(typeof req, 'object');

    const id = getSignedCookie(req, COOKIES.SESSION);
    if (!id) return null;

    const payload = await findSession(id);
    if (!payload) return null;

    return { id, payload };
}

function setSessionCookie(res, id, expires) {
    assert.strictEqual(typeof id, 'string');
    assert(expires instanceof Date);

    setSignedCookie(res, COOKIES.SESSION, id, { path: '/', expires });
}

function clearSessionCookie(res) {
    clearSignedCookie(res, COOKIES.SESSION, { path: '/' });
}

// the login session of the browser of req, or a new empty one. { id, payload, isNew, touched, oldId }
async function forRequest(req) {
    assert.strictEqual(typeof req, 'object');

    const existing = await getSession(req);
    if (existing) return { id: existing.id, payload: structuredClone(existing.payload), isNew: false, touched: false, oldId: null };

    return { id: util.newId(), payload: { uid: util.newId() }, isNew: true, touched: false, oldId: null };
}

function loginAccount(session, { accountId, loginTs }) {
    assert.strictEqual(typeof session, 'object');
    assert.strictEqual(typeof accountId, 'string');

    Object.assign(session.payload, { accountId, loginTs: loginTs || util.epochTime() });
    session.touched = true;
}

// a new id after each interaction, so that a session id seen before login cannot be used afterwards
function rotateId(session) {
    assert.strictEqual(typeof session, 'object');

    if (session.isNew) return;
    session.oldId ||= session.id;
    session.id = util.newId();
    session.touched = true;
}

// per client state of the session: { grantId }. sessions from before can also have sid and persistsLogout, which are unused
function authorizationFor(session, clientId) {
    assert.strictEqual(typeof session, 'object');
    assert.strictEqual(typeof clientId, 'string');

    session.payload.authorizations ||= {};
    session.payload.authorizations[clientId] ||= {};
    session.touched = true;
    return session.payload.authorizations[clientId];
}

// saves a logged in session with a fresh expiry and sets the cookie. sessions without an account are not kept
async function persist(res, session) {
    assert.strictEqual(typeof res, 'object');
    assert.strictEqual(typeof session, 'object');

    if (!session.payload.accountId) return;
    if (session.isNew && !session.touched) return;

    if (session.oldId) await sessions.remove(session.oldId);

    const now = util.epochTime();
    const payload = { iat: now, ...session.payload, jti: session.id, exp: now + util.TTL.Session };
    await sessions.save(payload);
    setSessionCookie(res, session.id, new Date(payload.exp * 1000));

    session.payload = payload;
    session.isNew = false;
    session.touched = false;
    session.oldId = null;
}

// paths of the interaction cookies. they are only sent to the interaction pages and to the resume url of the
// authorization endpoint (flow 'auth') or of the device flow ('device')
function interactionCookiePaths(uid, flow = 'auth') {
    assert.strictEqual(typeof uid, 'string');
    assert(flow === 'auth' || flow === 'device');

    return {
        [COOKIES.INTERACTION]: `${issuer.ROUTE_PREFIX}/interaction/${uid}`,
        [COOKIES.RESUME]: `${issuer.ROUTE_PREFIX}/${flow}/${uid}`,
    };
}

export default {
    COOKIES,

    load,
    unload,
    cookieSecret,

    getSignedCookie,
    setSignedCookie,
    clearSignedCookie,

    findSession,
    getSession,
    forRequest,
    loginAccount,
    rotateId,
    authorizationFor,
    persist,
    setSessionCookie,
    clearSessionCookie,
    interactionCookiePaths,
};
