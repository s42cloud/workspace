import { accessTokens, authorizationCodes, grants, isExpired, refreshTokens, sessions } from './oidc/records.js';
import assert from 'node:assert';
import authorizeEndpoint from './oidc/authorize.js';
import constants from './constants.js';
import deviceEndpoint from './oidc/device.js';
import { discovery, issuer, keys } from './oidc/provider.js';
import express from 'express';
import http from 'node:http';
import logger from './logger.js';
import { login } from './oidc/interactions.js';
import middleware from './middleware/index.js';
import oidcHttp from './oidc/http.js';
import oidcSession from './oidc/session.js';
import oidcUtil from './oidc/util.js';
import store from './oidc/store.js';
import tokenEndpoint, { exchange, introspectionEndpoint, userinfoEndpoint } from './oidc/token.js';
import util from 'node:util';

const { log } = logger('oidcserver');

// The OpenID provider of the dashboard domain, below /openid. The protocol is implemented in oidc/, this file runs its http
// server with the route table and has the functions the rest of the box uses. OpenID state is in the record store (store.js).
//
// Login to the dashboard, as an example:
// 1. Index.vue navigates to /openid/auth with the authorization code flow and PKCE
// 2. oidc/authorize.js starts a login interaction and redirects to the login page (oidc/interactions.js page(), oidc_login.html)
// 3. the login form posts to /openid/interaction/:uid/login, login.passwordLogin() checks the credentials
// 4. back at /openid/auth/:uid, oidc/authorize.js starts a consent interaction. The consent page submits itself
// 5. login.confirm() records the grant, oidc/authorize.js resumes again and redirects with the code
// 6. authcallback.html exchanges the code for an access token at /openid/token (oidc/token.js)

let gHttpServer = null;

// ends the logins of a user. refresh tokens stop working with their grant
async function revokeByUsername(username) {
    assert.strictEqual(typeof username, 'string');

    await sessions.removeByAccountId(username);
    await grants.removeByAccountId(username);
    await authorizationCodes.removeByAccountId(username);
    await accessTokens.removeByAccountId(username);
}

// ends a login session. codes and tokens issued without offline_access end with it
async function revokeBySessionUid(sessionUid) {
    assert.strictEqual(typeof sessionUid, 'string');

    await sessions.removeByUid(sessionUid);
}

// used by proxyauth logic to authenticate using a one time code. returns the username or null
async function consumeAuthCode(authCode, clientId) {
    assert.strictEqual(typeof authCode, 'string');
    assert.strictEqual(typeof clientId, 'string');

    return await authorizationCodes.redeemForProxyAuth(authCode, clientId);
}

// token exchange verification helpers for app-bridge and accesscontrol. the wrappers keep this module usable while the
// oidc modules are still loading, since the box imports them from each other.
async function verifyAccessToken(token, audience) {
    return await exchange.verifyAccessToken(token, audience);
}

async function verifyAccessTokenJwt(token, audience) {
    return await exchange.verifyAccessTokenJwt(token, audience);
}

function dashboardScopeList(scope) {
    return exchange.dashboardScopeList(scope);
}

// test helpers to seed codes, grants and tokens
async function _putAuthorizationCode(id, payload, { expiresAt = new Date(Date.now() + 60000), consumed = false } = {}) {
    assert.strictEqual(typeof id, 'string');
    assert.strictEqual(typeof payload, 'object');

    await authorizationCodes._putRecord(id, payload, { expiresAt, consumed });
}

async function _putAccessToken(id, { accountId, clientId, expiresIn = 3600 }) {
    assert.strictEqual(typeof accountId, 'string');
    assert.strictEqual(typeof clientId, 'string');

    await accessTokens._put(id, { accountId, clientId, expiresIn });
}

async function _putGrant(id, { accountId, clientId, exp, scope }) {
    assert.strictEqual(typeof accountId, 'string');
    assert.strictEqual(typeof clientId, 'string');
    assert.strictEqual(typeof exp, 'number');

    await grants._put(id, { accountId, clientId, exp, scope });
    return id;
}

async function _putRefreshToken(id, { accountId, clientId, grantId, iat, exp, scope }) {
    assert.strictEqual(typeof accountId, 'string');
    assert.strictEqual(typeof clientId, 'string');
    assert.strictEqual(typeof grantId, 'string');

    await refreshTokens._put(id, { accountId, clientId, grantId, iat, exp, scope });
    return id;
}

async function _findGrant(id) {
    return await grants._get(id);
}

async function _slideGrant(token) {
    return await grants.extend(token);
}

// This exposed to run on a cron job
async function cleanupExpired() {
    log('cleanupExpired');

    for (const name of Object.values(store.KINDS)) await store.removeExpired(name);
}

// unused and unexpired records per client, for the client list of the dashboard
async function countTokensByClients(clientIds) {
    assert(Array.isArray(clientIds));

    const { ACCESS_TOKEN, REFRESH_TOKEN, AUTHORIZATION_CODE, GRANT, SESSION, DEVICE_CODE, INTERACTION } = store.KINDS;
    const kindByKey = { accessToken: ACCESS_TOKEN, refreshToken: REFRESH_TOKEN, authorizationCode: AUTHORIZATION_CODE, grant: GRANT, session: SESSION, deviceCode: DEVICE_CODE, interaction: INTERACTION };

    const counts = Object.fromEntries(clientIds.map(cid => [ cid, Object.fromEntries(Object.keys(kindByKey).map(key => [ key, 0 ])) ]));
    const now = Date.now();

    for (const [ key, kind ] of Object.entries(kindByKey)) {
        for (const record of await store.list(kind)) {
            if (record.consumed || isExpired(record, now)) continue;
            const cid = record.payload?.clientId;
            if (cid && Object.hasOwn(counts, cid)) counts[cid][key]++;
        }
    }

    return counts;
}

function notFound(req, res) {
    res.status(404).json({ error: 'invalid_request', error_description: 'unrecognized route or not allowed method' });
}

async function start() {
    assert(gHttpServer === null, 'OIDC server already started');

    await keys.load();
    await oidcSession.load();
    await issuer.load();

    log(`start: OpenID provider at ${issuer.get()}`);

    const app = express();
    app.disable('x-powered-by');
    app.enable('trust proxy');

    const json = express.json({ strict: true, limit: '2mb' });
    const urlencoded = express.urlencoded({ extended: false, limit: '56kb' });

    // the JSON endpoints answer CORS preflights. clientAuth authenticates the client in req.oidcClient
    const clientAuth = [ oidcHttp.noStore, oidcHttp.cors, oidcHttp.authenticateClient ];

    app.get    ('/openid/auth',                                        authorizeEndpoint.authorize, authorizeEndpoint.errorHandler);
    app.post   ('/openid/auth',                                        urlencoded, authorizeEndpoint.authorize, authorizeEndpoint.errorHandler);
    app.get    ('/openid/auth/:uid',                                   authorizeEndpoint.resume, authorizeEndpoint.errorHandler);

    app.options('/openid/token',                                       oidcHttp.preflight('POST'));
    app.post   ('/openid/token',                                       urlencoded, clientAuth, tokenEndpoint.token, oidcHttp.errorHandler);

    app.options('/openid/me',                                          oidcHttp.preflight('GET,POST'));
    app.get    ('/openid/me',                                          oidcHttp.noStore, oidcHttp.cors, userinfoEndpoint.authenticateBearer, userinfoEndpoint.userinfo, oidcHttp.errorHandler);
    app.post   ('/openid/me',                                          urlencoded, oidcHttp.noStore, oidcHttp.cors, userinfoEndpoint.authenticateBearer, userinfoEndpoint.userinfo, oidcHttp.errorHandler);

    app.options('/openid/token/introspection',                         oidcHttp.preflight('POST'));
    app.post   ('/openid/token/introspection',                         urlencoded, clientAuth, oidcHttp.parseParams(introspectionEndpoint.PARAMETERS), introspectionEndpoint.introspection, oidcHttp.errorHandler);
    app.options('/openid/token/revocation',                            oidcHttp.preflight('POST'));
    app.post   ('/openid/token/revocation',                            urlencoded, clientAuth, oidcHttp.parseParams(introspectionEndpoint.PARAMETERS), introspectionEndpoint.revocation, oidcHttp.errorHandler);

    app.options('/openid/device/auth',                                 oidcHttp.preflight('POST'));
    app.post   ('/openid/device/auth',                                 urlencoded, clientAuth, deviceEndpoint.deviceAuthorization, oidcHttp.errorHandler);
    app.get    ('/openid/device',                                      deviceEndpoint.verificationPage, deviceEndpoint.errorHandler);
    app.post   ('/openid/device',                                      urlencoded, deviceEndpoint.verify, deviceEndpoint.errorHandler);
    app.get    ('/openid/device/:uid',                                 deviceEndpoint.resume, deviceEndpoint.errorHandler);

    app.get    ('/openid/interaction/:uid',                            oidcHttp.noStore, login.page);
    app.post   ('/openid/interaction/:uid/login',                      oidcHttp.noStore, json, login.loadInteraction, login.passwordLogin);
    app.post   ('/openid/interaction/:uid/passkey_auth_options',       oidcHttp.noStore, json, login.loadInteraction, login.passkeyAuthOptions);
    app.post   ('/openid/interaction/:uid/passkey_login',              oidcHttp.noStore, json, login.loadInteraction, login.passkeyLogin);
    app.post   ('/openid/interaction/:uid/confirm',                    oidcHttp.noStore, json, login.loadInteraction, login.confirm);
    app.get    ('/openid/interaction/:uid/abort',                      oidcHttp.noStore, login.abort);

    app.options('/openid/.well-known/openid-configuration',            oidcHttp.preflight('GET'));
    app.options('/openid/.well-known/oauth-authorization-server',      oidcHttp.preflight('GET'));
    app.options('/openid/jwks',                                        oidcHttp.preflight('GET'));
    app.options('/openid/jwks_rsaonly',                                oidcHttp.preflight('GET'));
    app.get    ('/openid/.well-known/openid-configuration',            oidcHttp.cors, discovery.getMetadata);
    app.get    ('/openid/.well-known/oauth-authorization-server',      oidcHttp.cors, discovery.getMetadata);
    app.get    ('/openid/jwks',                                        oidcHttp.cors, discovery.getJwks);
    app.get    ('/openid/jwks_rsaonly',                                oidcHttp.cors, discovery.getRsaJwks);

    app.use('/openid', notFound);
    app.use(middleware.lastMile());

    gHttpServer = http.createServer(app);
    await util.promisify(gHttpServer.listen.bind(gHttpServer))(constants.OIDC_PORT, '127.0.0.1');
}

async function stop() {
    if (!gHttpServer) return;

    await util.promisify(gHttpServer.close.bind(gHttpServer))();
    gHttpServer = null;
    keys.unload();
    oidcSession.unload();
    issuer.unload();
}

export default {
    start,
    stop,
    revokeByUsername,
    revokeBySessionUid,
    consumeAuthCode,
    verifyAccessToken,
    verifyAccessTokenJwt,
    dashboardScopeList,
    MAIL_AUDIENCE: oidcUtil.MAIL_AUDIENCE,

    cleanupExpired,
    countTokensByClients,

    _putAuthorizationCode,
    _putAccessToken,
    _putGrant,
    _putRefreshToken,
    _findGrant,
    _slideGrant,
};
