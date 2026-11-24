import assert from 'node:assert';
import blobs from '../blobs.js';
import dashboard from '../dashboard.js';
import * as jose from 'jose';
import logger from '../logger.js';
import util from './util.js';

const { log } = logger('oidc/provider');

// The provider-wide state: issuer url, signing keys and discovery metadata. The provider lives below this path of the
// dashboard domain.

const ROUTE_PREFIX = '/openid';

let gIssuer = null;

// the issuer url follows the dashboard location. loaded when the server starts
async function loadIssuer() {
    const { fqdn } = await dashboard.getLocation();
    gIssuer = `https://${fqdn}${ROUTE_PREFIX}`;
}

function unloadIssuer() {
    gIssuer = null;
}

function getIssuer() {
    assert(gIssuer, 'OIDC issuer is not loaded');
    return gIssuer;
}

const issuer = {
    ROUTE_PREFIX,

    load: loadIssuer,
    unload: unloadIssuer,
    get: getIssuer,
};

// signing keys of the OpenID provider. the private JWKs are stored as blobs, the kid is the RFC 7638 thumbprint
const KEY_BLOBS = [
    { alg: 'EdDSA', blobId: blobs.OIDC_KEY_EDDSA },
    { alg: 'RS256', blobId: blobs.OIDC_KEY_RS256 },
];

let gKeys = null; // [ { alg, kid, privateJwk, publicJwk, privateKey } ]
let gKeySet = null; // local JWK set of the public keys, built on first verification

async function loadOrGenerate(alg, blobId) {
    assert.strictEqual(typeof alg, 'string');
    assert.strictEqual(typeof blobId, 'string');

    const stored = await blobs.getString(blobId);
    if (stored) {
        log(`Using existing OIDC ${alg} key`);
        return JSON.parse(stored);
    }

    log(`Generating new OIDC ${alg} key`);
    const { privateKey } = await jose.generateKeyPair(alg, { extractable: true });
    const privateJwk = Object.assign(await jose.exportJWK(privateKey), { alg }); // alg is optional, but wp requires it
    await blobs.setString(blobId, JSON.stringify(privateJwk));
    return privateJwk;
}

function toPublicJwk(privateJwk, kid) {
    assert.strictEqual(typeof privateJwk, 'object');
    assert.strictEqual(typeof kid, 'string');

    // only the public members, in a stable order
    if (privateJwk.kty === 'OKP') return { kty: 'OKP', use: 'sig', kid, alg: privateJwk.alg, crv: privateJwk.crv, x: privateJwk.x };
    if (privateJwk.kty === 'RSA') return { kty: 'RSA', use: 'sig', kid, alg: privateJwk.alg, e: privateJwk.e, n: privateJwk.n };

    throw new Error(`unsupported key type ${privateJwk.kty}`);
}

async function loadKeys() {
    const loadedKeys = [];

    for (const { alg, blobId } of KEY_BLOBS) {
        const privateJwk = await loadOrGenerate(alg, blobId);
        const kid = privateJwk.kid || await jose.calculateJwkThumbprint(privateJwk);
        loadedKeys.push({ alg, kid, privateJwk, publicJwk: toPublicJwk(privateJwk, kid), privateKey: await jose.importJWK(privateJwk, alg) });
    }

    gKeySet = null;
    gKeys = loadedKeys;
}

function unloadKeys() {
    gKeys = null;
    gKeySet = null;
}

function getKeys() {
    assert(gKeys, 'OIDC keys are not loaded');
    return gKeys;
}

// public JWK set of the provider. rsaOnly is for clients that cannot handle the OKP key type
function publicJwks({ rsaOnly = false } = {}) {
    assert.strictEqual(typeof rsaOnly, 'boolean');

    const publicKeys = getKeys().map(k => k.publicJwk);
    return { keys: rsaOnly ? publicKeys.filter(k => k.kty === 'RSA') : publicKeys };
}

function getKeySet() {
    assert(gKeys, 'OIDC keys are not loaded');

    if (!gKeySet) gKeySet = jose.createLocalJWKSet(publicJwks());
    return gKeySet;
}

function signingAlgorithms() {
    return getKeys().map(k => k.alg);
}

async function sign(payload, { alg, typ }) {
    assert.strictEqual(typeof payload, 'object');
    assert.strictEqual(typeof alg, 'string');
    assert(typeof typ === 'string' || typ === undefined);

    const key = getKeys().find(k => k.alg === alg);
    if (!key) throw new Error(`no signing key for ${alg}`);

    const header = { alg, kid: key.kid };
    if (typ) header.typ = typ;

    return await new jose.SignJWT(payload).setProtectedHeader(header).sign(key.privateKey);
}

// returns the payload or null if the token is not valid. options are passed on to jose.jwtVerify (issuer, audience, typ)
async function verify(token, options) {
    assert.strictEqual(typeof token, 'string');
    assert.strictEqual(typeof options, 'object');

    const keySet = getKeySet();
    try {
        const { payload } = await jose.jwtVerify(token, keySet, options);
        return payload;
    } catch {
        return null;
    }
}

const keys = {
    load: loadKeys,
    unload: unloadKeys,
    publicJwks,
    signingAlgorithms,
    sign,
    verify,
};

// claims released per scope. https://openid.net/specs/openid-connect-core-1_0.html#ScopeClaims
const SCOPE_CLAIMS = {
    email: [ 'email', 'email_verified' ],
    profile: [ 'family_name', 'given_name', 'locale', 'name', 'preferred_username', 'picture' ],
    groups: [ 'groups' ],
    contacts: [ 'contacts' ],
};

const SCOPES = [ 'openid', 'offline_access', ...Object.keys(SCOPE_CLAIMS) ];

const RESPONSE_TYPES = [
    'code',
    'id_token', 'id_token token',
    'code id_token', 'code token', 'code id_token token',
    'none',
];

const GRANT_TYPES = [
    'authorization_code',
    'implicit',
    'refresh_token',
    util.DEVICE_CODE_GRANT_TYPE,
    util.TOKEN_EXCHANGE_GRANT_TYPE,
];

// paths relative to the issuer
const ENDPOINTS = {
    authorization: '/auth',
    token: '/token',
    userinfo: '/me',
    jwks: '/jwks',
    introspection: '/token/introspection',
    revocation: '/token/revocation',
    deviceAuthorization: '/device/auth',
    codeVerification: '/device',
};

// https://openid.net/specs/openid-connect-discovery-1_0.html#ProviderMetadata and RFC 8414
function metadata(issuerUrl, algorithms) {
    assert.strictEqual(typeof issuerUrl, 'string');
    assert(Array.isArray(algorithms));

    return {
        issuer: issuerUrl,
        authorization_endpoint: `${issuerUrl}${ENDPOINTS.authorization}`,
        token_endpoint: `${issuerUrl}${ENDPOINTS.token}`,
        userinfo_endpoint: `${issuerUrl}${ENDPOINTS.userinfo}`,
        jwks_uri: `${issuerUrl}${ENDPOINTS.jwks}`,
        introspection_endpoint: `${issuerUrl}${ENDPOINTS.introspection}`,
        revocation_endpoint: `${issuerUrl}${ENDPOINTS.revocation}`,
        device_authorization_endpoint: `${issuerUrl}${ENDPOINTS.deviceAuthorization}`,

        scopes_supported: SCOPES,
        claims_supported: [ 'sub', ...Object.values(SCOPE_CLAIMS).flat(), 'sid', 'auth_time', 'iss' ],
        claim_types_supported: [ 'normal' ],
        claims_parameter_supported: false,
        request_uri_parameter_supported: false,
        subject_types_supported: [ 'public' ],

        response_types_supported: RESPONSE_TYPES,
        response_modes_supported: [ 'form_post', 'fragment', 'query' ],
        grant_types_supported: GRANT_TYPES,
        code_challenge_methods_supported: [ 'S256' ],
        authorization_response_iss_parameter_supported: true,

        token_endpoint_auth_methods_supported: [ 'client_secret_basic', 'client_secret_post', 'none' ],
        id_token_signing_alg_values_supported: algorithms,
    };
}

// GET /.well-known/openid-configuration and /.well-known/oauth-authorization-server. readable from any origin (http.cors)
function getMetadata(req, res) {
    res.json(metadata(issuer.get(), keys.signingAlgorithms()));
}

function sendJwks(req, res, rsaOnly) {
    res.set('content-type', 'application/jwk-set+json; charset=utf-8');
    res.send(keys.publicJwks({ rsaOnly })); // https://github.com/panva/jose/discussions/654
}

// GET /jwks
function getJwks(req, res) {
    sendJwks(req, res, false);
}

// GET /jwks_rsaonly. cloudflare access cannot handle the OKP key type. https://github.com/sebadob/rauthy/issues/1229#issuecomment-3610993452
function getRsaJwks(req, res) {
    res.set('cache-control', 'no-store');
    sendJwks(req, res, true);
}

const discovery = {
    SCOPE_CLAIMS,
    SCOPES,
    RESPONSE_TYPES,
    ENDPOINTS,
    metadata,
    getMetadata,
    getJwks,
    getRsaJwks,
};

export { issuer, keys, discovery };
