import { accessTokens, authorizationCodes, deviceCodes, grants, refreshTokens } from './records.js';
import apps from '../apps.js';
import assert from 'node:assert';
import { claims, idtoken } from './claims.js';
import crypto from 'node:crypto';
import dashboard from '../dashboard.js';
import { HttpSuccess } from '@cloudron/connect-lastmile';
import http, { clients } from './http.js';
import { issuer, keys } from './provider.js';
import * as jose from 'jose';
import logger from '../logger.js';
import safe from '@cloudron/safetydance';
import users from '../users.js';
import util from './util.js';

const { log } = logger('oidc/token');

// The token endpoint and its grants. https://datatracker.ietf.org/doc/html/rfc6749#section-3.2
// Client authentication, CORS and no-store are middleware in front of it, the client is in req.oidcClient.

const { PKCE_FORMAT, DEVICE_CODE_GRANT_TYPE, TOKEN_EXCHANGE_GRANT_TYPE } = util;
const ACCESS_TOKEN_TYPE = 'urn:ietf:params:oauth:token-type:access_token';
const MAIL_AUDIENCE = util.MAIL_AUDIENCE; // IMAP, SMTP and Sieve
const EXCHANGED_TOKEN_TTL = 15 * 60; // seconds
const MAX_DELEGATION_DEPTH = 3; // length of the act chain
const SIGNING_ALGORITHM = 'RS256'; // every resource server can verify RS256, not all can do EdDSA
const MAX_REFRESH_TOKEN_LIFETIME = 365.25 * 24 * 60 * 60; // refresh tokens are not rotated anymore after a year

const DASHBOARD_SCOPES = new Set([ 'profile', 'apps', 'admin' ]);

// manifest id of an app => scopes it may ask for on a dashboard-audience exchange
const DASHBOARD_SCOPE_GRANTS = new Map([
    [ 'io.cloudron.workspace', [ 'profile', 'apps', 'admin' ] ]
]);

// returns an error description or null
function checkPkce(verifier, challenge, method) {
    if (verifier !== undefined && !PKCE_FORMAT.test(verifier)) return 'code_verifier must be a string of 43 to 128 unreserved characters';
    if (verifier === undefined && challenge === undefined) return null;

    if (!verifier || !challenge || method !== 'S256') return 'grant request is invalid';
    const expected = Buffer.from(crypto.createHash('sha256').update(verifier).digest('base64url'));
    const actual = Buffer.from(challenge);
    if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) return 'grant request is invalid';
    return null;
}

// refresh tokens are given with offline_access, and to native apps that can keep a secret
function shouldIssueRefreshToken(client, scopes) {
    if (!client.grantTypes.includes('refresh_token') && !client.grantTypes.includes('authorization_code')) return false;
    return scopes.has('offline_access') || (client.applicationType === 'native' && clients.isConfidential(client));
}

async function isActiveUser(username) {
    const user = await users.getByUsername(username);
    return !!user && user.active;
}

// access token, id token and maybe refresh token for an authorization code or device code
async function issueTokens({ source, grant, client, gty }) {
    const sourceScopes = new Set((source.scope || '').split(' ').filter(Boolean));
    const scope = grants.scopeFiltered(grant, sourceScopes);
    const bound = source.expiresWithSession ? { expiresWithSession: true } : {};
    const common = { accountId: source.accountId, clientId: client.id, grantId: source.grantId, gty, sessionUid: source.sessionUid, ...bound };

    const accessTokenFields = { ...common, scope };
    if (source.claims) accessTokenFields.claims = source.claims;
    const accessToken = await accessTokens.issue(accessTokenFields);
    await safe(grants.extend({ grantId: source.grantId, clientId: client.id, scopes: new Set(scope.split(' ')) }), { debug: log });

    const body = { access_token: accessToken, expires_in: util.TTL.AccessToken };

    if (sourceScopes.has('openid')) {
        const idToken = await idtoken.issue({
            client,
            accountId: source.accountId,
            scope,
            nonce: source.nonce,
            authTime: source.claims?.id_token?.auth_time ? source.authTime : undefined,
        });
        if (idToken) body.id_token = idToken;
    }

    if (shouldIssueRefreshToken(client, sourceScopes)) {
        const refreshTokenFields = { ...common, authTime: source.authTime, scope: source.scope };
        if (source.claims) refreshTokenFields.claims = source.claims;
        if (source.nonce !== undefined) refreshTokenFields.nonce = source.nonce;
        body.refresh_token = await refreshTokens.issue(refreshTokenFields);
    }

    if (source.scope) body.scope = scope;
    body.token_type = 'Bearer';
    return body;
}

// https://openid.net/specs/openid-connect-core-1_0.html#TokenEndpoint
async function authorizationCodeGrant(req, res, next) {
    const client = req.oidcClient;
    const { params, error: paramsError } = http.readParams(req.body, [ 'code', 'code_verifier', 'redirect_uri' ]);
    if (paramsError) return http.sendError(res, 'invalid_request', paramsError);

    if (params.redirect_uri === undefined && client.redirectUris.length === 1) [ params.redirect_uri ] = client.redirectUris;
    if (!params.code) return http.sendError(res, 'invalid_request', 'missing required parameter(s) (code)');
    if (!params.redirect_uri) return http.sendError(res, 'invalid_request', 'missing required parameter(s) (redirect_uri)');

    const found = await authorizationCodes.find(params.code);
    if (!found) return http.sendError(res, 'invalid_grant', 'authorization code not found');
    const { code } = found;
    if (code.clientId !== client.id) return http.sendError(res, 'invalid_grant', 'client mismatch');
    if (code.exp <= util.epochTime()) return http.sendError(res, 'invalid_grant', 'authorization code is expired');

    const { grant, error: grantError } = await grants.validFor(code);
    if (grantError) return http.sendError(res, 'invalid_grant', grantError);

    const pkceError = checkPkce(params.code_verifier, code.codeChallenge, code.codeChallengeMethod);
    if (pkceError) return http.sendError(res, pkceError === 'grant request is invalid' ? 'invalid_grant' : 'invalid_request', pkceError);
    if (code.redirectUri !== params.redirect_uri) return http.sendError(res, 'invalid_grant', 'authorization code redirect_uri mismatch');

    // a code that is used twice was probably stolen. everything issued for its grant is revoked
    if (found.consumed || !await authorizationCodes.consume(params.code)) {
        await grants.revoke(code.grantId);
        return http.sendError(res, 'invalid_grant', 'authorization code already consumed');
    }

    if (!await isActiveUser(code.accountId)) return http.sendError(res, 'invalid_grant', 'authorization code invalid (referenced account not found)');

    next(new HttpSuccess(200, await issueTokens({ source: code, grant, client, gty: 'authorization_code' })));
}

// https://datatracker.ietf.org/doc/html/rfc8628#section-3.4
async function deviceCodeGrant(req, res, next) {
    const client = req.oidcClient;
    const { params, error: paramsError } = http.readParams(req.body, [ 'device_code' ]);
    if (paramsError) return http.sendError(res, 'invalid_request', paramsError);
    if (!params.device_code) return http.sendError(res, 'invalid_request', 'missing required parameter(s) (device_code)');

    const found = await deviceCodes.find(params.device_code);
    if (!found) return http.sendError(res, 'invalid_grant', 'device code not found');
    const { code } = found;
    if (code.clientId !== client.id) return http.sendError(res, 'invalid_grant', 'client mismatch');
    if (code.exp <= util.epochTime()) return http.sendError(res, 'expired_token', 'device code is expired');
    if (!code.accountId && !code.error) return http.sendError(res, 'authorization_pending', 'authorization request is still pending as the end-user hasn\'t yet completed the user interaction steps');

    if (found.consumed || !await deviceCodes.consume(params.device_code)) {
        if (code.grantId) await grants.revoke(code.grantId);
        return http.sendError(res, 'invalid_grant', 'device code already consumed');
    }
    if (code.error) return http.sendError(res, code.error, code.errorDescription);

    const { grant, error: grantError } = await grants.validFor(code);
    if (grantError) return http.sendError(res, 'invalid_grant', grantError);
    if (!await isActiveUser(code.accountId)) return http.sendError(res, 'invalid_grant', 'device code invalid (referenced account not found)');

    next(new HttpSuccess(200, await issueTokens({ source: code, grant, client, gty: 'device_code' })));
}

// public clients get a new refresh token on every use, confidential ones when 70% of its lifetime passed
function shouldRotate(client, refreshToken) {
    const now = util.epochTime();
    if (now - (refreshToken.iiat || refreshToken.iat) >= MAX_REFRESH_TOKEN_LIFETIME) return false;
    if (!clients.isConfidential(client)) return true;

    const passed = Math.floor(100 * ((now - refreshToken.iat) / (refreshToken.exp - refreshToken.iat)));
    return Math.max(Math.min(100, passed), 0) >= 70;
}

function withGrantType(gty) {
    if (!gty) return 'refresh_token';
    return gty.endsWith('refresh_token') ? gty : `${gty} refresh_token`;
}

// https://datatracker.ietf.org/doc/html/rfc6749#section-6
async function refreshTokenGrant(req, res, next) {
    const client = req.oidcClient;
    const { params, error: paramsError } = http.readParams(req.body, [ 'refresh_token', 'scope' ]);
    if (paramsError) return http.sendError(res, 'invalid_request', paramsError);
    if (!params.refresh_token) return http.sendError(res, 'invalid_request', 'missing required parameter(s) (refresh_token)');
    if (!util.isValidScope(params.scope)) return http.sendError(res, 'invalid_request', 'scope contains invalid characters');

    const found = await refreshTokens.find(params.refresh_token);
    if (!found) return http.sendError(res, 'invalid_grant', 'refresh token not found');
    let refreshToken = found.token;
    if (refreshToken.clientId !== client.id) return http.sendError(res, 'invalid_grant', 'client mismatch');
    if (refreshToken.exp <= util.epochTime()) return http.sendError(res, 'invalid_grant', 'refresh token is expired');

    const { grant, error: grantError } = await grants.validFor(refreshToken);
    if (grantError) return http.sendError(res, 'invalid_grant', grantError);

    const tokenScopes = new Set((refreshToken.scope || '').split(' ').filter(Boolean));
    if (params.scope) {
        const missing = params.scope.split(' ').filter(s => !tokenScopes.has(s));
        if (missing.length) return http.sendError(res, 'invalid_scope', `refresh token missing requested ${missing.length === 1 ? 'scope' : 'scopes'}`, { scope: missing.join(' ') });
    }

    if (!await isActiveUser(refreshToken.accountId)) return http.sendError(res, 'invalid_grant', 'refresh token invalid (referenced account not found)');

    // a refresh token that is used after it was rotated was probably stolen. everything issued for its grant is revoked
    const rotate = shouldRotate(client, refreshToken);
    if (found.consumed || (rotate && !await refreshTokens.consume(params.refresh_token))) {
        await refreshTokens.remove(params.refresh_token);
        await grants.revoke(refreshToken.grantId);
        return http.sendError(res, 'invalid_grant', 'refresh token already used');
    }

    let refreshTokenValue = params.refresh_token;
    if (rotate) {
        const { iat, exp, kind, jti, ...rest } = refreshToken; // eslint-disable-line no-unused-vars
        refreshToken = { ...rest, gty: withGrantType(refreshToken.gty), rotations: typeof refreshToken.rotations === 'number' ? refreshToken.rotations + 1 : 1 };
        refreshTokenValue = await refreshTokens.issue(refreshToken);
    }

    const scopes = params.scope ? new Set(params.scope.split(' ')) : tokenScopes;
    const scope = grants.scopeFiltered(grant, scopes);
    const accessTokenFields = { accountId: refreshToken.accountId, clientId: client.id, grantId: refreshToken.grantId, gty: withGrantType(refreshToken.gty), sessionUid: refreshToken.sessionUid, scope };
    if (refreshToken.expiresWithSession) accessTokenFields.expiresWithSession = true;
    if (refreshToken.claims) accessTokenFields.claims = refreshToken.claims;
    const accessToken = await accessTokens.issue(accessTokenFields);
    await safe(grants.extend({ grantId: refreshToken.grantId, clientId: client.id, scopes: new Set(scope.split(' ')) }), { debug: log });

    const body = { access_token: accessToken, expires_in: util.TTL.AccessToken };

    if (scopes.has('openid')) {
        const idToken = await idtoken.issue({
            client,
            accountId: refreshToken.accountId,
            scope,
            nonce: refreshToken.nonce,
            authTime: refreshToken.claims?.id_token?.auth_time ? refreshToken.authTime : undefined,
        });
        if (idToken) body.id_token = idToken;
    }

    body.refresh_token = refreshTokenValue;
    if (refreshToken.scope || scope) body.scope = scope;
    body.token_type = 'Bearer';

    next(new HttpSuccess(200, body));
}

// RFC 8693 token exchange. Apps exchange a user's access token for a short-lived JWT that only the resource (audience) accepts
// resource is an app origin, the workspace origin (workspace API and app bridge) or the mail server
async function resolveResource(resource) {
    assert.strictEqual(typeof resource, 'string');

    if (resource === MAIL_AUDIENCE) return { audience: MAIL_AUDIENCE, app: null };

    const url = URL.parse(resource);
    if (!url || url.protocol !== 'https:' || url.origin !== resource) return null;

    const { fqdn: dashboardFqdn } = await dashboard.getLocation();
    if (url.hostname === dashboardFqdn) return { audience: resource, app: null, dashboard: true };

    const app = await apps.getByFqdn(url.hostname);
    if (!app) return null;

    return { audience: resource, app };
}

// returns the payload of a JWT access token issued by token exchange for audience or null
async function verifyAccessTokenJwt(jwt, audience) {
    assert.strictEqual(typeof jwt, 'string');
    assert.strictEqual(typeof audience, 'string');

    return await keys.verify(jwt, { issuer: issuer.get(), audience, typ: 'at+jwt' });
}

// returns the active user of a JWT access token issued by token exchange for audience, or null
async function verifyAccessToken(accessToken, audience) {
    assert.strictEqual(typeof accessToken, 'string');
    assert.strictEqual(typeof audience, 'string');

    const payload = await verifyAccessTokenJwt(accessToken, audience);
    if (!payload) return null;

    const user = await users.getByUsername(payload.sub);
    if (!user || !user.active) return null;

    return user;
}

function delegationDepth(act) {
    let depth = 0;
    for (let actor = act; actor; actor = actor.act) ++depth;
    return depth;
}

// returns { username, exp, act, scope } or null. the subject is an access token issued to clientId or
// a JWT exchanged for the calling app (chained exchange, when the app calls on while serving a request)
async function resolveSubjectToken(subjectToken, clientId, audience) {
    assert.strictEqual(typeof subjectToken, 'string');
    assert.strictEqual(typeof clientId, 'string');

    const accessToken = await accessTokens.find(subjectToken);
    if (accessToken) {
        if (accessToken.clientId !== clientId || !accessToken.accountId) return null;

        return { username: accessToken.accountId, exp: accessToken.exp || null, act: null, scope: null };
    }

    if (typeof audience !== 'string') return null;

    const payload = await verifyAccessTokenJwt(subjectToken, audience);
    if (!payload || typeof payload.sub !== 'string') return null;

    return { username: payload.sub, exp: payload.exp, act: payload.act || null, scope: payload.scope || null };
}

// audience of a JWT previously exchanged for this client. an installed app's tokens are addressed to its origin
async function subjectTokenAudience(client) {
    if (!client.appId) return null;

    const app = await apps.get(client.appId);
    if (!app) return null;

    return `https://${app.fqdn}`;
}

// words allowed on a dashboard-audience token. [] when scope is omitted, null when a word is not allowed
function dashboardScopeList(scope) {
    if (!scope) return [];

    const scopes = scope.split(' ').filter(Boolean);
    if (scopes.length === 0 || scopes.some(s => !DASHBOARD_SCOPES.has(s))) return null;

    return [ ...new Set(scopes) ];
}

async function grantedDashboardScopes(client) {
    if (!client.appId) return [];

    const app = await apps.get(client.appId);
    if (!app) return [];

    return DASHBOARD_SCOPE_GRANTS.get(app.manifest.id) || [];
}

// the token exchange grant of the token endpoint. subject_token (the user's oidc token). resource - where to use the token aka the audience
async function exchangeGrant(req, res, next) {
    const client = req.oidcClient;

    if (Array.isArray(req.body.resource)) return http.sendError(res, 'invalid_target', 'a single resource is required');
    const { params, error: paramsError } = http.readParams(req.body, [ 'subject_token', 'subject_token_type', 'requested_token_type', 'resource', 'scope' ]);
    if (paramsError) return http.sendError(res, 'invalid_request', paramsError);

    if (!params.subject_token) return http.sendError(res, 'invalid_request', 'missing required parameter \'subject_token\'');
    if (params.subject_token_type !== ACCESS_TOKEN_TYPE) return http.sendError(res, 'invalid_request', 'unsupported subject_token_type');
    if (params.requested_token_type && params.requested_token_type !== ACCESS_TOKEN_TYPE) return http.sendError(res, 'invalid_request', 'unsupported requested_token_type');
    if (typeof params.resource !== 'string') return http.sendError(res, 'invalid_target', 'a single resource is required');
    if (!util.isValidScope(params.scope)) return http.sendError(res, 'invalid_request', 'scope contains invalid characters');

    if (!clients.isConfidential(client)) return http.sendError(res, 'unauthorized_client', 'public clients cannot exchange tokens');
    const actor = `client:${client.id}`;

    const subject = await resolveSubjectToken(params.subject_token, client.id, await subjectTokenAudience(client));
    if (!subject) return http.sendError(res, 'invalid_grant', 'invalid subject_token');
    if (delegationDepth(subject.act) >= MAX_DELEGATION_DEPTH) return http.sendError(res, 'invalid_grant', 'delegation chain is too long');

    // a chained exchange can only narrow the scope of the incoming token
    let scope = params.scope || subject.scope || undefined;
    if (subject.scope && params.scope) {
        const allowed = subject.scope.split(' ');
        if (!params.scope.split(' ').every(s => allowed.includes(s))) return http.sendError(res, 'invalid_scope', 'scope exceeds the scope of the subject_token', { scope: params.scope });
        scope = params.scope;
    }

    const user = await users.getByUsername(subject.username);
    if (!user || !user.active) return http.sendError(res, 'invalid_grant', 'user is not active');

    const target = await resolveResource(params.resource);
    if (!target) return http.sendError(res, 'invalid_target', 'unknown resource');
    if (target.app && !apps.canAccess(target.app, user)) return http.sendError(res, 'invalid_grant', 'user has no access to the resource');
    if (target.dashboard && scope) {
        // the scope of a chained subject was set by another app, since app audiences do not validate it
        if (subject.act) return http.sendError(res, 'invalid_grant', 'a scoped dashboard token needs a subject_token issued to the client');

        const scopes = dashboardScopeList(scope);
        const granted = await grantedDashboardScopes(client);
        if (!scopes || !scopes.every(s => granted.includes(s))) return http.sendError(res, 'invalid_scope', 'scope is not allowed for this client', { scope });

        // admin is left out for a user below admin, so that the workspace can ask for the same scope for every user
        const issued = scopes.filter(s => s !== 'admin' || users.compareRoles(user.role, users.ROLE_ADMIN) >= 0);
        if (issued.length === 0) return http.sendError(res, 'invalid_scope', 'admin scope needs an admin user', { scope });
        scope = issued.join(' ');
    }

    const now = util.epochTime();
    const expiresIn = subject.exp ? Math.min(EXCHANGED_TOKEN_TTL, subject.exp - now) : EXCHANGED_TOKEN_TTL;
    if (expiresIn <= 0) return http.sendError(res, 'invalid_grant', 'subject_token has expired');

    // the requested scope, not the client's. for the dashboard audience, limited to DASHBOARD_SCOPE_GRANTS
    const act = subject.act ? { sub: actor, act: subject.act } : { sub: actor };
    const payload = { uid: user.id, act, jti: util.newId(), sub: user.username, iat: now, exp: now + expiresIn };
    if (scope) payload.scope = scope;
    Object.assign(payload, { client_id: client.id, iss: issuer.get(), aud: target.audience });

    next(new HttpSuccess(200, {
        access_token: await keys.sign(payload, { alg: SIGNING_ALGORITHM, typ: 'at+jwt' }),
        issued_token_type: ACCESS_TOKEN_TYPE,
        token_type: 'Bearer',
        expires_in: expiresIn
    }));
}

// POST /token
async function token(req, res, next) {
    const { params, error } = http.readParams(req.body, [ 'grant_type' ]);
    if (error) return http.sendError(res, 'invalid_request', error);

    const grantType = params.grant_type;
    if (!grantType) return http.sendError(res, 'invalid_request', 'missing required parameter(s) (grant_type)');

    const handlers = {
        authorization_code: authorizationCodeGrant,
        refresh_token: refreshTokenGrant,
        [DEVICE_CODE_GRANT_TYPE]: deviceCodeGrant,
        [TOKEN_EXCHANGE_GRANT_TYPE]: exchangeGrant,
    };
    if (!Object.hasOwn(handlers, grantType)) return http.sendError(res, 'unsupported_grant_type', 'unsupported grant_type requested');
    if (!req.oidcClient.grantTypes.includes(grantType)) return http.sendError(res, 'unauthorized_client', 'requested grant type is not allowed for this client');

    // resource indicators are only supported by the token exchange grant
    if (grantType !== TOKEN_EXCHANGE_GRANT_TYPE && req.body?.resource !== undefined) {
        return http.sendError(res, 'invalid_target', 'resource indicator is missing, or unknown');
    }

    await handlers[grantType](req, res, next);
}

// Token introspection (https://datatracker.ietf.org/doc/html/rfc7662) and revocation (https://datatracker.ietf.org/doc/html/rfc7009).
// The client is authenticated by middleware and in req.oidcClient, the parameters are in req.oidcParams.

const PARAMETERS = [ 'token', 'token_type_hint' ];

// the token parameter is required. JWTs are self-contained and cannot be looked up. returns [ error, description ] or null
function checkTokenParam(value, endpointName) {
    if (!value) return [ 'invalid_request', 'missing required parameter(s) (token)' ];
    if (safe(() => jose.decodeProtectedHeader(value))) {
        return [ 'unsupported_token_type', `Structured JWT Tokens cannot be ${endpointName === 'revocation' ? 'revoked' : 'introspected'} via the ${endpointName}_endpoint` ];
    }
    return null;
}

// who may see the details of a token. app clients only for users that can access the app
async function introspectionAllowed(client, foundToken) {
    if (!clients.isConfidential(client) && foundToken.clientId !== client.id) return false;
    if (!client.appId) return true;

    const app = await apps.get(client.appId);
    if (!app) return false;

    const user = await users.getByUsername(foundToken.accountId);
    return apps.canAccess(app, user);
}

// the access or refresh token value refers to: { token, isAccessToken } or null. a rotated refresh token is not valid
async function findToken(value) {
    const accessToken = await accessTokens.find(value);
    if (accessToken) return { token: accessToken, isAccessToken: true };

    const found = await refreshTokens.find(value);
    if (!found || found.consumed || found.token.exp <= util.epochTime()) return null;
    return { token: found.token, isAccessToken: false };
}

// POST /token/introspection
async function introspection(req, res, next) {
    const client = req.oidcClient;
    const { token: value } = req.oidcParams;

    const paramError = checkTokenParam(value, 'introspection');
    if (paramError) return http.sendError(res, ...paramError);

    const found = await findToken(value);
    if (!found) return next(new HttpSuccess(200, { active: false }));

    const { token: foundToken, isAccessToken } = found;
    if (foundToken.grantId && (await grants.validFor(foundToken)).error) return next(new HttpSuccess(200, { active: false }));
    if (!await introspectionAllowed(client, foundToken)) return next(new HttpSuccess(200, { active: false }));

    const body = { active: true };
    if (foundToken.accountId) body.sub = foundToken.accountId;
    Object.assign(body, {
        client_id: foundToken.clientId,
        exp: foundToken.exp,
        iat: foundToken.iat,
        iss: issuer.get(),
        aud: foundToken.aud,
        scope: foundToken.scope || undefined,
        token_type: isAccessToken ? 'Bearer' : undefined,
    });
    next(new HttpSuccess(200, Object.fromEntries(Object.entries(body).filter(([ , v ]) => v !== undefined))));
}

// POST /token/revocation. a refresh token takes its grant with it. unknown tokens are not an error
async function revocation(req, res) {
    const client = req.oidcClient;
    const { token: value } = req.oidcParams;

    const paramError = checkTokenParam(value, 'revocation');
    if (paramError) return http.sendError(res, ...paramError);

    const accessToken = await accessTokens.find(value);
    const found = accessToken ? null : await refreshTokens.find(value);
    const refreshToken = found && found.token.exp > util.epochTime() ? found.token : null; // rotated ones can still be revoked
    const tokenValue = accessToken || refreshToken;
    if (!tokenValue) return res.status(200).send('');

    if (tokenValue.clientId !== client.id) {
        if (!clients.isConfidential(client)) return res.status(200).send('');
        return http.sendError(res, 'invalid_request', 'client is not authorized to revoke the presented token');
    }

    if (accessToken) {
        await accessTokens.revoke(value);
    } else {
        await refreshTokens.remove(value);
        if (refreshToken.grantId) await grants.revoke(refreshToken.grantId);
    }

    res.status(200).send('');
}

// The userinfo endpoint. https://openid.net/specs/openid-connect-core-1_0.html#UserInfo

// errors come with a bearer challenge. https://datatracker.ietf.org/doc/html/rfc6750#section-3
function sendBearerError(res, error, description, { scope } = {}) {
    const params = [ `realm="${issuer.get()}"`, `error="${error}"` ];
    if (description) params.push(`error_description="${description.replace(/["\\]/g, '')}"`);
    if (scope) params.push(`scope="${scope}"`);
    res.set('www-authenticate', `Bearer ${params.join(', ')}`);
    http.sendError(res, error, description, { scope });
}

// the access token from the authorization header or a form body: { token } or { error, description }.
// https://datatracker.ietf.org/doc/html/rfc6750#section-2
function getAccessToken(req) {
    if (req.query?.access_token !== undefined) return { error: 'invalid_request', description: 'access tokens must not be provided via query parameter' };

    const header = req.headers.authorization;
    const inHeader = typeof header === 'string' && header !== '';
    const inBody = req.is('application/x-www-form-urlencoded') && typeof req.body?.access_token === 'string' && req.body.access_token !== '';

    if (!inHeader && !inBody) return { error: 'invalid_token', description: 'no access token provided' };
    if (inHeader && inBody) return { error: 'invalid_request', description: 'access token must only be provided using one mechanism' };
    if (inBody) return { token: req.body.access_token };

    const [ scheme, value, ...rest ] = header.split(' ');
    if (scheme.toLowerCase() !== 'bearer' || !value || rest.length) return { error: 'invalid_request', description: 'invalid authorization header value format' };
    return { token: value };
}

// middleware that puts the valid access token into req.oidcAccessToken
async function authenticateBearer(req, res, next) {
    const { token: value, error, description } = getAccessToken(req);
    if (error === 'invalid_token') {
        // without any token, the challenge only names the realm. https://datatracker.ietf.org/doc/html/rfc6750#section-3.1
        res.set('www-authenticate', `Bearer realm="${issuer.get()}"`);
        return http.sendError(res, error, description);
    }
    if (error) return sendBearerError(res, error, description);

    const accessToken = await accessTokens.find(value);
    if (!accessToken) return sendBearerError(res, 'invalid_token', 'access token not found');

    req.oidcAccessToken = accessToken;
    next();
}

// GET and POST /me
async function userinfo(req, res, next) {
    const accessToken = req.oidcAccessToken;

    const tokenScopes = (accessToken.scope || '').split(' ').filter(Boolean);
    if (!tokenScopes.includes('openid')) return sendBearerError(res, 'insufficient_scope', 'access token missing openid scope', { scope: 'openid' });
    if (accessToken.aud !== undefined) return sendBearerError(res, 'invalid_token', 'token audience prevents accessing the userinfo endpoint');

    const scope = req.method === 'POST' ? req.body?.scope : req.query?.scope;
    if (scope !== undefined && scope !== '') {
        if (typeof scope !== 'string') return sendBearerError(res, 'invalid_request', 'scope parameter must not be provided twice');
        if (!util.isValidScope(scope)) return sendBearerError(res, 'invalid_request', 'scope contains invalid characters');

        const missing = scope.split(' ').filter(s => !tokenScopes.includes(s));
        if (missing.length) return sendBearerError(res, 'insufficient_scope', 'access token missing requested scope', { scope: missing.join(' ') });
    }

    const client = await clients.resolve(accessToken.clientId);
    if (!client) return sendBearerError(res, 'invalid_token', 'associated client not found');
    const originError = http.checkOrigin(req, res, client);
    if (originError) return sendBearerError(res, 'invalid_request', originError);

    const { grant, error } = await grants.validFor(accessToken);
    if (error) return sendBearerError(res, 'invalid_token', error);

    const result = await claims.forScope(accessToken.accountId, grants.scopeFiltered(grant, new Set((scope || accessToken.scope).split(' '))));
    if (!result) return sendBearerError(res, 'invalid_token', 'associated account not found');

    next(new HttpSuccess(200, result));
}

const tokenEndpoint = {
    token,
};

const exchange = {
    TOKEN_EXCHANGE_GRANT_TYPE,
    MAIL_AUDIENCE,

    grant: exchangeGrant,
    verifyAccessToken,
    verifyAccessTokenJwt,
    dashboardScopeList,
};

const introspectionEndpoint = {
    PARAMETERS,
    introspection,
    revocation,
};

const userinfoEndpoint = {
    authenticateBearer,
    userinfo,
};

export { tokenEndpoint, exchange, introspectionEndpoint, userinfoEndpoint };

export default tokenEndpoint;
