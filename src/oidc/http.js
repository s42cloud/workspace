import assert from 'node:assert';
import apps from '../apps.js';
import crypto from 'node:crypto';
import { HttpSuccess } from '@cloudron/connect-lastmile';
import logger from '../logger.js';
import oidcClients from '../oidcclients.js';
import safe from '@cloudron/safetydance';

const { log } = logger('oidc/http');

// HTTP mechanics of the JSON endpoints: request parsing, client authentication, CORS and error responses.
// Handlers send errors at the point of failure with sendError().

// app redirect uris can be just a path. those are valid on every domain of the app
function appRedirectUris(client, app) {
    const domains = [ app.fqdn ].concat(app.aliasDomains.map(d => d.fqdn), app.secondaryDomains.map(d => d.fqdn));

    // native callbacks for apps have custom schema like app.immich:/
    const redirectUris = [];
    for (const uri of client.loginRedirectUri.split(',').map(s => s.trim())) {
        if (URL.canParse(uri)) redirectUris.push(uri);
        else redirectUris.push(...domains.map(fqdn => `https://${fqdn}${uri}`));
    }
    return redirectUris;
}

// returns the client with everything the protocol needs or null.
// { id, name, appId, secret, applicationType, tokenEndpointAuthMethod, idTokenSignedResponseAlg, responseTypes, grantTypes, redirectUris }
async function resolve(id) {
    assert.strictEqual(typeof id, 'string');

    const [error, client] = await safe(oidcClients.get(id));
    if (error || !client) {
        log(`resolve: error getting client ${id}`, error);
        return null;
    }

    assert(client.applicationType === 'web' || client.applicationType === 'native');
    assert(client.tokenSignatureAlgorithm === 'RS256' || client.tokenSignatureAlgorithm === 'EdDSA');
    assert(Array.isArray(client.responseTypes));
    assert(Array.isArray(client.grantTypes));
    assert(client.tokenEndpointAuthMethod === 'none' || client.tokenEndpointAuthMethod === 'client_secret_basic');

    const result = {
        id,
        name: client.name || '',
        appId: client.appId || '',
        secret: client.secret || '', // public clients (tokenEndpointAuthMethod 'none') have an empty secret
        applicationType: client.applicationType,
        tokenEndpointAuthMethod: client.tokenEndpointAuthMethod,
        idTokenSignedResponseAlg: client.tokenSignatureAlgorithm,
        responseTypes: client.responseTypes,
        grantTypes: client.grantTypes,
        redirectUris: client.loginRedirectUri.split(',').map(s => s.trim()),
    };

    if (!client.appId) return result;

    const [appError, app] = await safe(apps.get(client.appId));
    if (appError || !app) {
        log(`resolve: Unknown app for client with appId ${client.appId}`);
        return null;
    }

    // implicit flow is opt-in on the app manifest. it is not stored on the client row
    if (client.id === `${app.id}-oidc` && app.manifest?.addons?.oidc?.useImplicitFlow) {
        result.responseTypes = [ 'code', 'id_token' ];
        const grantTypes = result.grantTypes.slice();
        grantTypes.splice(grantTypes.indexOf('authorization_code') + 1, 0, 'implicit');
        result.grantTypes = grantTypes;
    }

    result.redirectUris = appRedirectUris(client, app);

    return result;
}

function isConfidential(client) {
    assert.strictEqual(typeof client, 'object');

    return client.tokenEndpointAuthMethod !== 'none';
}

// client_id and client_secret are form-urlencoded before they are put into the basic header. RFC 6749 section 2.3.1
// returns null without a basic header, { clientId, secret } or { error } if the header is malformed
function parseBasicAuthorization(header) {
    if (typeof header !== 'string' || !header.startsWith('Basic ')) return null;

    const decoded = Buffer.from(header.slice('Basic '.length).trim(), 'base64').toString('utf8');
    const index = decoded.indexOf(':');
    if (index === -1) return { error: 'invalid authorization header value format' };

    const [ clientId, secret ] = [ decoded.slice(0, index), decoded.slice(index + 1) ].map(s => safe(() => decodeURIComponent(s.replace(/\+/g, '%20'))));
    if (clientId === null || secret === null) return { error: 'client_id and client_secret in the authorization header are not properly encoded' };

    return { clientId, secret };
}

function secretsEqual(a, b) {
    const digestA = crypto.createHash('sha256').update(a).digest();
    const digestB = crypto.createHash('sha256').update(b).digest();
    return crypto.timingSafeEqual(digestA, digestB);
}

// authenticates the client of a token, introspection, revocation or device authorization request.
// confidential clients use client_secret_basic or client_secret_post. public clients only send client_id.
// returns { client } or { error, description } with the OAuth error code
async function authenticate(req) {
    assert.strictEqual(typeof req, 'object');

    const body = req.body || {};
    const basic = parseBasicAuthorization(req.headers.authorization);

    if (basic?.error) return { error: 'invalid_request', description: basic.error };
    if (basic && body.client_secret !== undefined) return { error: 'invalid_request', description: 'client authentication must only be provided using one mechanism' };
    if (basic && body.client_id !== undefined && body.client_id !== basic.clientId) return { error: 'invalid_request', description: 'mismatch in body and authorization client ids' };

    const clientId = basic ? basic.clientId : body.client_id;
    if (typeof clientId !== 'string' || !clientId) return { error: 'invalid_client', description: 'no client authentication mechanism provided' };

    const client = await resolve(clientId);
    if (!client) return { error: 'invalid_client', description: 'client authentication failed' };

    if (!isConfidential(client)) {
        if (basic || body.client_secret !== undefined) return { error: 'invalid_client', description: 'client authentication failed' };
        return { client };
    }

    const secret = basic ? basic.secret : body.client_secret;
    if (typeof secret !== 'string' || !secret || !secretsEqual(secret, client.secret)) return { error: 'invalid_client', description: 'client authentication failed' };

    return { client };
}

const clients = {
    resolve,
    authenticate,
    isConfidential,
};

// all other errors are 400
const STATUS_CODES = {
    invalid_client: 401,
    invalid_token: 401,
    insufficient_scope: 403,
    server_error: 500,
};

const CORS_MAX_AGE = 3600;

// the body of an error response. https://datatracker.ietf.org/doc/html/rfc6749#section-5.2
function oauthError(error, description, scope) {
    assert.strictEqual(typeof error, 'string');

    const body = { error };
    if (description) body.error_description = description;
    if (scope) body.scope = scope;
    return body;
}

// a client that tried basic auth gets a Basic challenge with invalid_client. https://datatracker.ietf.org/doc/html/rfc6749#section-5.2
function sendError(res, error, description, { scope } = {}) {
    assert.strictEqual(typeof res, 'object');
    assert.strictEqual(typeof error, 'string');

    if (error === 'invalid_client' && res.req.headers.authorization?.startsWith('Basic ')) res.set('www-authenticate', 'Basic realm="openid"');
    res.status(STATUS_CODES[error] || 400).json(oauthError(error, description, scope));
}

// the string parameters names of source (a query or form body): { params } or { error } if a parameter is repeated
function readParams(source, names) {
    assert(Array.isArray(names));

    const params = {};
    const dupes = [];
    for (const name of names) {
        const value = source?.[name];
        if (value === undefined || value === '') continue;
        if (typeof value !== 'string') dupes.push(name);
        else params[name] = value;
    }

    if (dupes.length) return { error: `${dupes.join(', ')} ${dupes.length === 1 ? 'parameter' : 'parameters'} must not be provided twice` };
    return { params };
}

// middleware that puts the parameters of the form body into req.oidcParams
function parseParams(names) {
    assert(Array.isArray(names));

    function parse(req, res, next) {
        const { params, error } = readParams(req.body, names);
        if (error) return sendError(res, 'invalid_request', error);

        req.oidcParams = params;
        next();
    }

    return parse;
}

function noStore(req, res, next) {
    res.set('cache-control', 'no-store');
    next();
}

// CORS headers of an actual request. which origin a client may call from is checked by authenticateClient
function cors(req, res, next) {
    res.vary('Origin');
    res.set('access-control-allow-origin', req.get('origin') || '*');
    res.set('access-control-expose-headers', 'WWW-Authenticate');
    next();
}

// answers a CORS preflight request. requests without Access-Control-Request-Method go on
function preflight(allowMethods) {
    assert.strictEqual(typeof allowMethods, 'string');

    function answer(req, res, next) {
        res.vary('Origin');
        if (!req.get('access-control-request-method')) return next();

        res.set('access-control-allow-origin', req.get('origin') || '*');
        res.set('access-control-max-age', String(CORS_MAX_AGE));
        res.set('access-control-allow-methods', allowMethods);
        const allowHeaders = req.get('access-control-request-headers');
        if (allowHeaders) res.set('access-control-allow-headers', allowHeaders);
        res.status(204).end();
    }

    return answer;
}

// browsers may only call on behalf of a client from an origin it redirects back to. returns an error description or null
function checkOrigin(req, res, client) {
    assert.strictEqual(typeof client, 'object');

    // the origin has to be the one of a redirect uri. a string prefix like https://app.example.co is not enough
    const origin = req.get('origin');
    if (!origin || client.redirectUris.some(uri => URL.parse(uri)?.origin === origin)) return null;

    res.removeHeader('access-control-allow-origin');
    return `origin ${origin} not allowed for client: ${client.id}`;
}

// middleware that authenticates the client and puts it into req.oidcClient
async function authenticateClient(req, res, next) {
    const { client, error, description } = await authenticate(req);
    if (error) return sendError(res, error, description);

    const originError = checkOrigin(req, res, client);
    if (originError) return sendError(res, 'invalid_request', originError);

    req.oidcClient = client;
    next();
}

// error middleware of the JSON endpoints. a body that does not parse is the client's fault, everything else is ours.
// handlers answer with next(new HttpSuccess()), which goes on to lastMile
function errorHandler(error, req, res, next) {
    if (error instanceof HttpSuccess || res.headersSent) return next(error);

    res.set('cache-control', 'no-store');
    if (error?.type === 'entity.parse.failed' || error?.type === 'entity.too.large') return sendError(res, 'invalid_request', 'could not parse the request body');

    log('unexpected error', error);
    sendError(res, 'server_error', 'internal server error');
}

export { clients };

export default {
    oauthError,
    sendError,
    readParams,
    parseParams,
    noStore,
    cors,
    preflight,
    checkOrigin,
    authenticateClient,
    errorHandler,
};
