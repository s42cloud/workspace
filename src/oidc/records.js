import assert from 'node:assert';
import constants from '../constants.js';
import loginTokens from '../login-tokens.js';
import logger from '../logger.js';
import oidcClients from '../oidcclients.js';
import safe from '@cloudron/safetydance';
import store from './store.js';
import users from '../users.js';
import util from './util.js';

const { log } = logger('oidc/records');

// The records of the provider. Each kind is a small object on top of store.js with the operations the protocol needs.
// The record payloads are the ones oidc-provider used, see the comments of each kind below.

const { KINDS } = store;

// the payload of a record, or null if there is none, it is of another kind or it expired (unless ignoreExpiration)
function payloadOf(kind, record, { ignoreExpiration = false } = {}) {
    if (!record || !record.payload) return null;

    const { payload } = record;
    if (payload.kind && payload.kind !== kind) return null;
    if (!ignoreExpiration && (typeof payload.exp !== 'number' || payload.exp <= Math.floor(Date.now() / 1000))) return null;
    return payload;
}

function isExpired(record, now = Date.now()) {
    assert.strictEqual(typeof record, 'object');

    if (!record.expiresAt) return false;
    return new Date(record.expiresAt).getTime() <= now;
}

// the lifetime fields of a new payload
function lifetime(ttl) {
    assert.strictEqual(typeof ttl, 'number');

    const now = Math.floor(Date.now() / 1000);
    return { iat: now, exp: now + ttl };
}

// shared operations of a record kind. extras adds the operations that are specific to the kind.
function defineRecord(kind, ttl, extras = function () { return {}; }) {
    const base = {
        async get(id) {
            assert.strictEqual(typeof id, 'string');

            return payloadOf(kind, await store.get(kind, id));
        },

        async findBy(field, value, { ignoreExpiration = false } = {}) {
            assert.strictEqual(typeof field, 'string');

            return payloadOf(kind, await store.findBy(kind, field, value), { ignoreExpiration });
        },

        // { payload, consumed } or null. expiry is left to the caller, so that it can tell expired records apart
        async findRecord(id) {
            assert.strictEqual(typeof id, 'string');

            const record = await store.get(kind, id);
            const payload = payloadOf(kind, record, { ignoreExpiration: true });
            return payload ? { payload, consumed: !!record.consumed } : null;
        },

        async create(fields) {
            assert.strictEqual(typeof fields, 'object');

            const payload = { ...fields, kind, ...lifetime(ttl) };
            await store.put(kind, payload);
            return payload;
        },

        async put(payload) {
            assert.strictEqual(typeof payload, 'object');

            await store.put(kind, { ...payload, kind });
        },

        async consume(id) {
            assert.strictEqual(typeof id, 'string');

            return await store.consume(kind, id);
        },

        async remove(id) {
            assert.strictEqual(typeof id, 'string');

            await store.remove(kind, id);
        },

        async removeBy(field, value) {
            assert.strictEqual(typeof field, 'string');

            return await store.removeBy(kind, field, value);
        },

        // test helper
        async _putRecord(record) {
            assert.strictEqual(typeof record.id, 'string');

            await store._putRecord(kind, record);
        },
    };

    return { ...base, ...extras(base) };
}

// Login sessions of browsers: { jti, uid, accountId, loginTs, authorizations: { [clientId]: { grantId } }, iat, exp }.
// jti is the id in the session cookie and changes after every login. uid stays the same for the whole session.
const sessions = defineRecord(KINDS.SESSION, util.TTL.Session, function (base) {
    return {
        async save(session) {
            assert.strictEqual(typeof session, 'object');

            await base.put(session);
        },

        async findByUid(uid) {
            assert.strictEqual(typeof uid, 'string');

            return await base.findBy('uid', uid);
        },

        async removeByUid(uid) {
            assert.strictEqual(typeof uid, 'string');

            await base.removeBy('uid', uid);
        },

        async removeByAccountId(accountId) {
            assert.strictEqual(typeof accountId, 'string');

            await base.removeBy('accountId', accountId);
        },

        // codes and tokens issued without offline_access end with the login session (expiresWithSession). they are only valid
        // while the session lasts and still points to their grant
        async isBound(token) {
            assert.strictEqual(typeof token, 'object');

            if (!token.expiresWithSession) return true;

            const session = await base.findBy('uid', token.sessionUid || '');
            if (!session) return false;

            return session.accountId === token.accountId && session.authorizations?.[token.clientId]?.grantId === token.grantId;
        },
    };
});

// Opaque access tokens of apps: { jti (the token), clientId, accountId, grantId, gty, scope, sessionUid, claims,
// expiresWithSession, iat, exp }. Tokens of the dashboard, the cli and local development are login tokens instead
// (login-tokens.js), which the workspace API accepts.
const accessTokens = defineRecord(KINDS.ACCESS_TOKEN, util.TTL.AccessToken, function (base) {
    function isLoginTokenClient(clientId) {
        return [ oidcClients.ID_WEBADMIN, oidcClients.ID_DEVELOPMENT, oidcClients.ID_CLI ].includes(clientId);
    }

    // returns the token
    async function issue(fields) {
        assert.strictEqual(typeof fields, 'object');
        assert.strictEqual(typeof fields.clientId, 'string');
        assert.strictEqual(typeof fields.accountId, 'string');

        const id = util.newId();

        if (!isLoginTokenClient(fields.clientId)) {
            await store.put(KINDS.ACCESS_TOKEN, { ...fields, jti: id, kind: KINDS.ACCESS_TOKEN, ...lifetime(util.TTL.AccessToken) });
            return id;
        }

        const user = await users.getByUsername(fields.accountId);
        if (!user) throw new Error(`Cannot create login token for unknown user ${fields.accountId}`);

        // lets the dashboard end the OpenID session together with the login token
        const oidcContext = { grantId: fields.grantId || null, sessionUid: fields.sessionUid || null };
        const expirationTime = new Date(Date.now() + constants.DEFAULT_TOKEN_EXPIRATION_MSECS);
        const [error] = await safe(loginTokens.add({ clientId: fields.clientId, userId: user.id, expirationTime, accessToken: id, oidcContext }));
        if (error) {
            log('Error adding access token', error);
            throw error;
        }

        return id;
    }

    // the valid token or null. login tokens come back as { accountId, clientId } without scope, they are for the workspace API only
    async function find(id) {
        assert.strictEqual(typeof id, 'string');

        const [error, loginToken] = await safe(loginTokens.getByAccessToken(id));
        if (!error && loginToken) {
            const user = await users.get(loginToken.userId);
            return user ? { accountId: user.username, clientId: loginToken.clientId } : null;
        }

        const token = payloadOf(KINDS.ACCESS_TOKEN, await store.get(KINDS.ACCESS_TOKEN, id));
        if (!token || !await sessions.isBound(token)) return null;
        return token;
    }

    async function revoke(id) {
        assert.strictEqual(typeof id, 'string');

        await safe(loginTokens.delByAccessToken(id)); // NOT_FOUND for app tokens
        await store.remove(KINDS.ACCESS_TOKEN, id);
    }

    async function removeByGrantId(grantId) {
        assert.strictEqual(typeof grantId, 'string');

        await base.removeBy('grantId', grantId);
        await loginTokens.delByOidcGrantId(grantId);
    }

    async function removeByAccountId(accountId) {
        assert.strictEqual(typeof accountId, 'string');

        await base.removeBy('accountId', accountId);
    }

    // test helper to seed an access token issued to an app client
    async function _put(id, { accountId, clientId, expiresIn = 3600 }) {
        assert.strictEqual(typeof id, 'string');

        const iat = Math.floor(Date.now() / 1000);
        await store.put(KINDS.ACCESS_TOKEN, { jti: id, kind: KINDS.ACCESS_TOKEN, accountId, clientId, iat, exp: iat + expiresIn, gty: 'authorization_code' });
    }

    return {
        issue,
        find,
        revoke,
        removeByGrantId,
        removeByAccountId,
        _put,
    };
});

// Authorization codes: { jti (the code), clientId, accountId, grantId, redirectUri, scope, sessionUid, authTime, nonce,
// codeChallenge, codeChallengeMethod, claims, expiresWithSession, iat, exp }. A code can be redeemed once.
const authorizationCodes = defineRecord(KINDS.AUTHORIZATION_CODE, util.TTL.AuthorizationCode, function (base) {
    // returns the code
    async function issue(fields) {
        assert.strictEqual(typeof fields, 'object');

        const code = { ...fields, jti: util.newId(), kind: KINDS.AUTHORIZATION_CODE, ...lifetime(util.TTL.AuthorizationCode) };
        await store.put(KINDS.AUTHORIZATION_CODE, code);
        return code.jti;
    }

    async function find(id) {
        assert.strictEqual(typeof id, 'string');

        const found = await base.findRecord(id);
        if (!found || !await sessions.isBound(found.payload)) return null;

        return { code: found.payload, consumed: found.consumed };
    }

    async function consume(id) {
        assert.strictEqual(typeof id, 'string');

        return await base.consume(id);
    }

    // proxyauth logs in with a one time code of its client. returns the username or null
    async function redeemForProxyAuth(id, clientId) {
        assert.strictEqual(typeof id, 'string');
        assert.strictEqual(typeof clientId, 'string');

        const payload = await store.take(KINDS.AUTHORIZATION_CODE, id, function (record) {
            if (record.consumed || isExpired(record)) return false;
            return record.payload?.clientId === clientId;
        });

        return payload?.accountId || null;
    }

    async function removeByGrantId(grantId) {
        assert.strictEqual(typeof grantId, 'string');

        await base.removeBy('grantId', grantId);
    }

    async function removeByAccountId(accountId) {
        assert.strictEqual(typeof accountId, 'string');

        await base.removeBy('accountId', accountId);
    }

    // test helper
    async function _putRecord(id, payload, { expiresAt, consumed }) {
        await store._putRecord(KINDS.AUTHORIZATION_CODE, { id, expiresAt, payload, consumed });
    }

    return {
        issue,
        find,
        consume,
        redeemForProxyAuth,
        removeByGrantId,
        removeByAccountId,
        _putRecord,
    };
});

// Refresh tokens: { jti (the token), clientId, accountId, grantId, gty, scope, sessionUid, authTime, nonce, claims,
// expiresWithSession, rotations, iiat (when the first token of the chain was issued), iat, exp }.
// A rotated token is marked consumed and kept until it expires, so that its reuse can be detected.
const refreshTokens = defineRecord(KINDS.REFRESH_TOKEN, util.TTL.RefreshToken, function (base) {
    // returns the token
    async function issue(fields) {
        assert.strictEqual(typeof fields, 'object');

        const { iat, exp } = lifetime(util.TTL.RefreshToken);
        const token = { iiat: iat, rotations: 0, ...fields, jti: util.newId(), kind: KINDS.REFRESH_TOKEN, iat, exp };
        await store.put(KINDS.REFRESH_TOKEN, token);
        return token.jti;
    }

    async function find(id) {
        assert.strictEqual(typeof id, 'string');

        const found = await base.findRecord(id);
        if (!found || !await sessions.isBound(found.payload)) return null;

        return { token: found.payload, consumed: found.consumed };
    }

    async function consume(id) {
        assert.strictEqual(typeof id, 'string');

        return await base.consume(id);
    }

    async function remove(id) {
        assert.strictEqual(typeof id, 'string');

        await base.remove(id);
    }

    async function removeByGrantId(grantId) {
        assert.strictEqual(typeof grantId, 'string');

        await base.removeBy('grantId', grantId);
    }

    // test helper
    async function _put(id, { accountId, clientId, grantId, iat, exp, scope = 'openid profile email offline_access' }) {
        assert.strictEqual(typeof id, 'string');

        await store.put(KINDS.REFRESH_TOKEN, { jti: id, kind: KINDS.REFRESH_TOKEN, accountId, clientId, grantId, iat, iiat: iat, exp, scope, rotations: 0 });
    }

    return {
        issue,
        find,
        consume,
        remove,
        removeByGrantId,
        _put,
    };
});

// Device codes of the device flow: { jti (the device code), userCode, clientId, params, deviceInfo, inFlight, iat, exp }.
// Once the user approved, the code also has { accountId, grantId, scope, sessionUid, authTime, claims, expiresWithSession },
// or { error, errorDescription } if not. The polling client redeems it once.
const deviceCodes = defineRecord(KINDS.DEVICE_CODE, util.TTL.DeviceCode, function (base) {
    // returns the new code
    async function issue({ clientId, userCode, params, deviceInfo }) {
        assert.strictEqual(typeof clientId, 'string');
        assert.strictEqual(typeof userCode, 'string');
        assert.strictEqual(typeof params, 'object');
        assert.strictEqual(typeof deviceInfo, 'object');

        const code = { jti: util.newId(), kind: KINDS.DEVICE_CODE, clientId, userCode, params, deviceInfo, ...lifetime(util.TTL.DeviceCode) };
        await store.put(KINDS.DEVICE_CODE, code);
        return code;
    }

    async function find(id) {
        assert.strictEqual(typeof id, 'string');

        const found = await base.findRecord(id);
        if (!found || !await sessions.isBound(found.payload)) return null;

        return { code: found.payload, consumed: found.consumed };
    }

    // the code for a normalized user code, also expired ones
    async function findByUserCode(userCode) {
        assert.strictEqual(typeof userCode, 'string');

        return await base.findBy('userCode', userCode, { ignoreExpiration: true });
    }

    // saves changes to a code. it keeps its expiry
    async function update(code) {
        assert.strictEqual(typeof code, 'object');

        await base.put(code);
    }

    async function consume(id) {
        assert.strictEqual(typeof id, 'string');

        return await base.consume(id);
    }

    async function removeByGrantId(grantId) {
        assert.strictEqual(typeof grantId, 'string');

        await base.removeBy('grantId', grantId);
    }

    return {
        issue,
        find,
        findByUserCode,
        update,
        consume,
        removeByGrantId,
    };
});

// A grant records what a user allowed a client: { jti, accountId, clientId, openid: { scope, claims }, resources, iat, exp }.
// Codes and tokens point to their grant and stop working when it is gone or expired.
const grants = defineRecord(KINDS.GRANT, util.TTL.Grant, function (base) {
    // offline_access clients (mobile apps) keep refreshing while in use. Their grant slides, so that an active session never
    // hits the fixed grant lifetime. Inactivity is still bounded by the refresh token lifetime, which only a refresh extends.
    const SLIDING_GRANT_RENEW_BELOW = 7 * 24 * 60 * 60; // renew once half the window is spent

    // the grant of a code or token: { grant } or { error } with the reason it is not valid
    async function validFor(token) {
        assert.strictEqual(typeof token, 'object');

        const grant = token.grantId ? payloadOf(KINDS.GRANT, await store.get(KINDS.GRANT, token.grantId), { ignoreExpiration: true }) : null;
        if (!grant) return { error: 'grant not found' };
        if (grant.exp <= util.epochTime()) return { error: 'grant is expired' };
        if (grant.clientId !== token.clientId) return { error: 'client mismatch' };
        if (grant.accountId !== token.accountId) return { error: 'accountId mismatch' };
        return { grant };
    }

    // the granted scopes, in the order they were granted
    function scopes(grant) {
        assert.strictEqual(typeof grant, 'object');

        return (grant.openid?.scope || '').split(' ').filter(Boolean);
    }

    // the granted scopes that are in filter (a Set), as scope string
    function scopeFiltered(grant, filter) {
        assert.strictEqual(typeof grant, 'object');
        assert(filter instanceof Set);

        return scopes(grant).filter(s => filter.has(s)).join(' ');
    }

    // records the consent of the user to scope (a list). extends the existing grant or creates a new one. returns the grant id
    async function confirm({ grantId, accountId, clientId, scope }) {
        assert(grantId === null || typeof grantId === 'string');
        assert.strictEqual(typeof accountId, 'string');
        assert.strictEqual(typeof clientId, 'string');
        assert(Array.isArray(scope));

        const grant = (grantId && await base.get(grantId)) || { jti: util.newId(), kind: KINDS.GRANT, accountId, clientId, ...lifetime(util.TTL.Grant) };
        if (scope.length) grant.openid = { ...grant.openid, scope: [ ...new Set(scopes(grant).concat(scope)) ].join(' ') };

        await base.put(grant);
        return grant.jti;
    }

    // called whenever an access token is issued (login and every refresh). the remaining lifetime check keeps the writes
    // to roughly one per half window. token is { grantId, clientId, scopes }
    async function extend(token) {
        assert.strictEqual(typeof token, 'object');

        if (!token.grantId) return;
        if (!token.clientId.endsWith('-oidc')) return; // app OIDC addon client, not the -oidc-public one
        if (!token.scopes.has('offline_access')) return;

        const grant = payloadOf(KINDS.GRANT, await store.get(KINDS.GRANT, token.grantId), { ignoreExpiration: true });
        if (!grant) return log(`extend: grant ${token.grantId} not found`);

        const now = util.epochTime();
        if (grant.exp > now && grant.exp - now > SLIDING_GRANT_RENEW_BELOW) return;

        await base.put({ ...grant, exp: now + util.TTL.Grant });
        log(`extend: extended grant ${grant.jti} for ${token.clientId}`);
    }

    // revokes the grant with everything issued for it. called when a code or refresh token is replayed or revoked
    async function revoke(grantId) {
        assert.strictEqual(typeof grantId, 'string');

        await accessTokens.removeByGrantId(grantId);
        await refreshTokens.removeByGrantId(grantId);
        await authorizationCodes.removeByGrantId(grantId);
        await deviceCodes.removeByGrantId(grantId);
        await store.remove(KINDS.GRANT, grantId);
    }

    async function removeByAccountId(accountId) {
        assert.strictEqual(typeof accountId, 'string');

        await base.removeBy('accountId', accountId);
    }

    // test helpers
    async function _put(id, { accountId, clientId, exp, scope = 'openid profile email offline_access' }) {
        assert.strictEqual(typeof id, 'string');

        await base.put({ jti: id, accountId, clientId, iat: Math.floor(Date.now() / 1000), exp, openid: { scope } });
    }

    async function _get(id) {
        return payloadOf(KINDS.GRANT, await store.get(KINDS.GRANT, id), { ignoreExpiration: true });
    }

    return {
        validFor,
        scopes,
        scopeFiltered,
        confirm,
        extend,
        revoke,
        removeByAccountId,
        _put,
        _get,
    };
});

// Pending authorization requests (flow 'auth') and device approvals (flow 'device') that need the user:
// { jti (the uid), flow, params (of the request), prompt ('login' or 'consent'), missingScopes (consent only),
//   sessionUid and accountId (the login session it belongs to, if any), grantId (the grant of the client, if any),
//   deviceCode (device flow), login (a login that happened earlier in this request), idTokenHintSub (subject of a verified
//   id_token_hint), result (what the user did), iat, exp }
const interactions = defineRecord(KINDS.INTERACTION, util.TTL.Interaction, function (base) {
    async function create(fields) {
        assert.strictEqual(typeof fields, 'object');

        return await base.create(fields);
    }

    async function get(uid) {
        assert.strictEqual(typeof uid, 'string');

        return await base.get(uid);
    }

    // saves changes to an interaction. it keeps its expiry
    async function update(interaction) {
        assert.strictEqual(typeof interaction, 'object');

        await base.put(interaction);
    }

    async function remove(uid) {
        assert.strictEqual(typeof uid, 'string');

        await base.remove(uid);
    }

    return {
        create,
        get,
        update,
        remove,
    };
});

export {
    isExpired,
    payloadOf,
    sessions,
    grants,
    accessTokens,
    authorizationCodes,
    refreshTokens,
    deviceCodes,
    interactions,
};
