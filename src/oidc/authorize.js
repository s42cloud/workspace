import assert from 'node:assert';
import { authorizationCodes, grants } from './records.js';
import { discovery, issuer, keys } from './provider.js';
import BoxError from '../boxerror.js';
import { idtoken } from './claims.js';
import http, { clients } from './http.js';
import interactions, { pages } from './interactions.js';
import * as jose from 'jose';
import logger from '../logger.js';
import oidcSession from './session.js';
import safe from '@cloudron/safetydance';
import util from './util.js';

const { log } = logger('oidc/authorize');

// the authorization endpoint (https://openid.net/specs/openid-connect-core-1_0.html#AuthorizationEndpoint) and its resume
// after a login or consent interaction.

const PARAMETERS = [
    'acr_values', 'claims_locales', 'client_id', 'code_challenge', 'code_challenge_method', 'display', 'id_token_hint',
    'login_hint', 'max_age', 'nonce', 'prompt', 'redirect_uri', 'registration', 'request', 'request_uri', 'resource',
    'response_mode', 'response_type', 'scope', 'state', 'ui_locales',
];
const RESPONSE_MODES = new Set([ 'query', 'fragment', 'form_post' ]);
const PROMPTS = new Set([ 'none', 'login', 'consent' ]);
const OPENID_GATED_PARAMETERS = [ 'acr_values', 'claims_locales', 'id_token_hint', 'max_age', 'nonce' ];

// An error of an authorization request is { error, description, redirectTo }. With redirectTo ({ redirectUri, state,
// responseMode }) it goes back to the client, without it is shown to the user. Only a known client with a registered
// redirect_uri gets errors back.
function pageError(error, description) {
    return { error, description, redirectTo: null };
}

function defaultResponseMode(responseType) {
    return typeof responseType === 'string' && responseType.includes('token') ? 'fragment' : 'query';
}

function promptSet(params) {
    return new Set(params.prompt ? params.prompt.split(' ') : []);
}

function formPostPage(action, payload) {
    const inputs = Object.entries(payload).map(([ name, value ]) => `<input type="hidden" name="${name}" value="${util.htmlSafe(value)}"/>`).join('\n');

    return `<!DOCTYPE html>
<html>
<head>
  <meta http-equiv="X-UA-Compatible" content="IE=edge">
  <title>Submitting Callback</title>
  <script>document.addEventListener('DOMContentLoaded', function () { document.forms[0].submit() });</script>
</head>
<body>
  <form method="post" action="${util.htmlSafe(action)}">
    ${inputs}
    <noscript>
      Your browser does not support JavaScript or you've disabled it.<br/>
      <button autofocus type="submit">Continue</button>
    </noscript>
  </form>
</body>
</html>`;
}

// sends the authorization response or error to the redirect uri of the client
function sendToClient(res, { responseMode, redirectUri }, payload) {
    const values = Object.fromEntries(Object.entries(payload).filter(([ , value ]) => value !== undefined));

    if (responseMode === 'form_post') {
        res.status('error' in values ? 400 : 200).type('html').send(formPostPage(redirectUri, values));
        return;
    }

    const url = new URL(redirectUri);
    if (responseMode === 'fragment') {
        url.hash = new URLSearchParams(values).toString();
    } else {
        for (const [ name, value ] of Object.entries(values)) url.searchParams.set(name, value);
    }
    res.redirect(303, url.href);
}

// the payload of an id_token_hint or null. it may have expired, it only has to be an id token that we issued to this client
async function verifyIdTokenHint(idTokenHint, client) {
    assert.strictEqual(typeof idTokenHint, 'string');
    assert.strictEqual(typeof client, 'object');

    const unverified = safe(() => jose.decodeJwt(idTokenHint));
    const currentDate = typeof unverified?.iat === 'number' ? new Date(unverified.iat * 1000) : undefined;
    return unverified ? await keys.verify(idTokenHint, { issuer: issuer.get(), audience: client.id, currentDate }) : null;
}

// validates the request of the client. returns { client, params, idTokenHint } with normalized params, or { error }
async function validateRequest(rawParams) {
    const params = { ...rawParams };

    if (!params.client_id) return { error: pageError('invalid_request', 'missing required parameter(s) (client_id)') };
    const client = await clients.resolve(params.client_id);
    if (!client) return { error: pageError('invalid_client', 'client is invalid') };

    // if a client only has one redirect uri specified, the client does not have to provide it in the request
    if (params.redirect_uri === undefined && client.redirectUris.length === 1) [ params.redirect_uri ] = client.redirectUris;
    if (!params.redirect_uri) return { error: pageError('invalid_request', 'missing required parameter(s) (redirect_uri)') };
    if (!client.redirectUris.includes(params.redirect_uri)) return { error: pageError('invalid_redirect_uri', 'redirect_uri did not match any of the client\'s registered redirect_uris') };

    // from here on, errors go back to the client
    const redirectTo = { redirectUri: params.redirect_uri, state: params.state, responseMode: RESPONSE_MODES.has(params.response_mode) ? params.response_mode : defaultResponseMode(params.response_type) };
    function clientError(error, description) {
        return { error: { error, description, redirectTo } };
    }

    if (params.request !== undefined) return clientError('request_not_supported', 'request parameter is not supported');
    if (params.request_uri !== undefined) return clientError('request_uri_not_supported', 'request_uri parameter is not supported');
    if (params.response_mode !== undefined && !RESPONSE_MODES.has(params.response_mode)) return clientError('unsupported_response_mode', 'unsupported response_mode requested');
    if (!params.response_type) return clientError('invalid_request', 'missing required parameter(s) (response_type)');
    if (params.registration !== undefined) return clientError('registration_not_supported', 'registration parameter is not supported');

    params.response_type = [ ...new Set(params.response_type.split(' ')) ].sort().join(' ');
    if (!discovery.RESPONSE_TYPES.includes(params.response_type)) return clientError('unsupported_response_type', 'unsupported response_type requested');
    if (!client.responseTypes.includes(params.response_type)) return clientError('invalid_request', 'requested response_type is not allowed for this client');
    if (params.response_mode === 'query' && defaultResponseMode(params.response_type) === 'fragment') return clientError('invalid_request', 'requested response_mode is not allowed for the requested response_type');
    if (params.response_mode === undefined) redirectTo.responseMode = defaultResponseMode(params.response_type);

    if (params.response_type.includes('id_token') && !params.nonce) return clientError('invalid_request', 'missing required parameter(s) (nonce)');

    const prompts = promptSet(params);
    if ([ ...prompts ].some(p => !PROMPTS.has(p))) return clientError('invalid_request', 'unsupported prompt value requested');
    if (prompts.has('none') && prompts.size !== 1) return clientError('invalid_request', 'prompt none must only be used alone');

    if (!util.isValidScope(params.scope)) return clientError('invalid_scope', 'scope contains invalid characters');
    const scopes = [ ...new Set(params.scope?.split(' ')) ];
    // offline_access is only granted with a code, explicit consent and a client that may use refresh tokens
    if (scopes.includes('offline_access') && (!params.response_type.includes('code') || !prompts.has('consent') || !client.grantTypes.includes('refresh_token'))) {
        scopes.splice(scopes.indexOf('offline_access'), 1);
    }
    if (scopes.length) params.scope = scopes.join(' ');
    else delete params.scope;

    if (!scopes.includes('openid')) {
        if (params.response_type.includes('id_token')) return clientError('invalid_request', 'openid scope must be requested for this response_type');
        const gated = OPENID_GATED_PARAMETERS.find(p => params[p] !== undefined);
        if (gated) return clientError('invalid_request', `openid scope must be requested when using the ${gated} parameter`);
    }

    if (params.code_challenge && !params.code_challenge_method) return clientError('invalid_request', 'code_challenge_method must be provided');
    if (params.code_challenge_method) {
        if (params.code_challenge_method !== 'S256') return clientError('invalid_request', 'not supported value of code_challenge_method');
        if (!params.code_challenge) return clientError('invalid_request', 'code_challenge must be provided with code_challenge_method');
    }
    if (params.response_type.includes('code') && !params.code_challenge && !clients.isConfidential(client)) {
        return clientError('invalid_request', 'Authorization Server policy requires PKCE to be used for this request');
    }
    if (params.code_challenge !== undefined && !util.PKCE_FORMAT.test(params.code_challenge)) return clientError('invalid_request', 'code_challenge must be a string of 43 to 128 unreserved characters');

    // resource indicators are only supported by the token exchange grant
    if (params.resource !== undefined) return clientError('invalid_target', 'resource indicator is missing, or unknown');

    if (params.max_age !== undefined) {
        const maxAge = Number(params.max_age);
        if (!/^\d+$/.test(params.max_age) || !Number.isSafeInteger(maxAge)) return clientError('invalid_request', 'invalid max_age parameter value');
        if (maxAge === 0) {
            delete params.max_age;
            prompts.add('login');
            params.prompt = [ ...prompts ].join(' ');
        }
    }

    const idTokenHint = params.id_token_hint !== undefined ? await verifyIdTokenHint(params.id_token_hint, client) : null;
    if (params.id_token_hint !== undefined && !idTokenHint) return clientError('invalid_request', 'could not validate id_token_hint');

    return { client, params, idTokenHint };
}

// prompt=login or prompt=consent that the user did not answer yet. result is what the user did in the interaction this
// request resumes from
function promptRequested(params, name, result, isResume) {
    return promptSet(params).has(name) && !(isResume && result?.[name]);
}

// why the user has to log in, as { error, description } for prompt=none, or null
function needsLogin({ params, session, result, idTokenHint, isResume }) {
    const { accountId, loginTs } = session.payload;

    if (promptRequested(params, 'login', result, isResume)) return { error: 'login_required', description: 'login prompt was not resolved' };
    if (!accountId) return { error: 'login_required', description: 'End-User authentication is required' };

    // max_age is the most seconds since the last login. a login during this request is recent enough
    const loginTooOld = !loginTs || util.epochTime() - loginTs > Number(params.max_age);
    if (params.max_age !== undefined && !result?.login && loginTooOld) return { error: 'login_required', description: 'End-User authentication could not be obtained' };

    if (idTokenHint && idTokenHint.sub !== accountId) return { error: 'login_required', description: 'id_token_hint and authenticated subject do not match' };

    return null;
}

// why the user has to consent, as { error, description, missingScopes } for prompt=none, or null.
// missingScopes are the requested scopes that the grant does not have yet
function needsConsent({ client, params, grant, result, isResume }) {
    const granted = new Set(grants.scopes(grant));
    const oidcScopes = new Set(discovery.SCOPES);
    const missingScopes = (params.scope || '').split(' ').filter(s => oidcScopes.has(s) && !granted.has(s));

    if (promptRequested(params, 'consent', result, isResume)) return { error: 'consent_required', description: 'consent prompt was not resolved', missingScopes };
    // another app on the device can claim the redirect uri of a native app, so the user confirms every time
    if (client.applicationType === 'native' && params.response_type !== 'none' && !result?.consent) return { error: 'interaction_required', description: 'native clients require End-User interaction', missingScopes };
    if (missingScopes.length) return { error: 'consent_required', description: 'requested scopes not granted', missingScopes };

    return null;
}

// issues what the response_type asks for. returns { out } or { error: { error, description } }
async function issue({ client, params, session, grant }) {
    const requestedScopes = new Set((params.scope || '').split(' ').filter(Boolean));
    const scope = grants.scopeFiltered(grant, requestedScopes);
    const authTimeRequested = params.max_age !== undefined || promptSet(params).has('login');
    const responseTypes = params.response_type.split(' ');
    const out = {};

    if (responseTypes.includes('code')) {
        const code = {
            accountId: session.payload.accountId,
            authTime: session.payload.loginTs,
            grantId: grant.jti,
            redirectUri: params.redirect_uri,
            scope,
            sessionUid: session.payload.uid,
            clientId: client.id,
        };
        if (authTimeRequested) code.claims = { id_token: { auth_time: { essential: true } } };
        if (params.code_challenge) Object.assign(code, { codeChallenge: params.code_challenge, codeChallengeMethod: params.code_challenge_method });
        if (params.nonce !== undefined) code.nonce = params.nonce;

        // without offline_access, the code and its tokens end with the login session
        if (!requestedScopes.has('offline_access')) code.expiresWithSession = true;

        out.code = await authorizationCodes.issue(code);
    }

    if (responseTypes.includes('id_token')) {
        out.id_token = await idtoken.issue({
            client,
            accountId: session.payload.accountId,
            scope,
            nonce: params.nonce,
            authTime: authTimeRequested ? session.payload.loginTs : undefined,
            code: out.code,
        });
        if (!out.id_token) return { error: { error: 'access_denied', description: 'account not found' } };
    }

    if (params.state !== undefined) out.state = params.state;
    if (!out.id_token) out.iss = issuer.get();

    return { out };
}

// decides whether the user has to log in or consent first. returns { destination } of the interaction page to redirect to,
// { grant } if the request can be answered or { error: { error, description } }. used by the authorization endpoint
// (flow 'auth') and the device flow
async function prepare(res, { client, params, session, result, idTokenHint, isResume, flow = 'auth', deviceCode }) {
    assert.strictEqual(typeof res, 'object');
    assert.strictEqual(typeof client, 'object');
    assert.strictEqual(typeof params, 'object');
    assert.strictEqual(typeof session, 'object');

    const { accountId } = session.payload;

    let grant = null;
    const grantId = result?.consent?.grantId || session.payload.authorizations?.[client.id]?.grantId;
    if (accountId && grantId) grant = await grants.get(grantId);
    if (grant) {
        if (grant.accountId !== accountId || grant.clientId !== client.id) throw new Error('grant does not belong to the session');
        oidcSession.authorizationFor(session, client.id).grantId = grant.jti;
    } else {
        grant = { accountId, clientId: client.id };
    }

    const login = needsLogin({ params, session, result, idTokenHint, isResume });
    const consent = login ? null : needsConsent({ client, params, grant, result, isResume });
    if (login || consent) {
        const { error, description } = login || consent;
        if (promptSet(params).has('none')) return { error: { error, description } };

        const destination = await interactions.create(res, {
            flow,
            prompt: login ? 'login' : 'consent',
            missingScopes: consent?.missingScopes,
            params,
            session,
            grantId: grant.jti,
            login: result?.login, // a login in this request is still a login for the next interaction (prompt=login, max_age)
            idTokenHintSub: idTokenHint?.sub, // the resume has to log in the hinted user as well
            deviceCode,
        });
        await oidcSession.persist(res, session);
        return { destination };
    }

    if (!grants.scopeFiltered(grant, new Set((params.scope || '').split(' ')))) {
        return { error: { error: 'access_denied', description: 'authorization request resolved without requesting interactions but no scope was granted' } };
    }

    return { grant };
}

// applies the result of an interaction to the session. a different user starts over with a new session
function applyLogin(session, result) {
    assert.strictEqual(typeof session, 'object');

    if (result?.login) {
        if (session.payload.accountId && session.payload.accountId !== result.login.accountId) {
            session = { id: util.newId(), payload: { uid: util.newId() }, isNew: true, touched: false, oldId: session.id };
        }
        oidcSession.loginAccount(session, { accountId: result.login.accountId });
    }
    oidcSession.rotateId(session);
    return session;
}

// sends an authorization error back to the client, or shows it to the user. { error, description, redirectTo }
async function sendAuthorizationError(res, { error, description, redirectTo }) {
    if (redirectTo) return sendToClient(res, redirectTo, { error, error_description: description, state: redirectTo.state, iss: issuer.get() });

    res.status(error === 'server_error' ? 500 : 400).type('html').send(await pages.error(description || error));
}

// common part of the authorization request and its resume
async function authorizeWithSession(req, res, options, redirectTo) {
    const { client, params, session } = options;

    const prepared = await prepare(res, options);
    if (prepared.error) return await sendAuthorizationError(res, { ...prepared.error, redirectTo });
    if (prepared.destination) return res.redirect(303, prepared.destination);

    const { out, error } = await issue({ client, params, session, grant: prepared.grant });
    if (error) return await sendAuthorizationError(res, { ...error, redirectTo });
    await oidcSession.persist(res, session);

    sendToClient(res, redirectTo, out);
}

// GET and POST /auth
async function authorize(req, res) {
    res.set('cache-control', 'no-store');

    const { params: rawParams, error: paramsError } = http.readParams(req.method === 'POST' ? req.body : req.query, PARAMETERS);
    if (paramsError) return await sendAuthorizationError(res, pageError('invalid_request', paramsError));

    const { client, params, idTokenHint, error } = await validateRequest(rawParams);
    if (error) return await sendAuthorizationError(res, error);

    const redirectTo = { redirectUri: params.redirect_uri, state: params.state, responseMode: params.response_mode || defaultResponseMode(params.response_type) };
    const session = await oidcSession.forRequest(req);
    await authorizeWithSession(req, res, { client, params, session, result: null, idTokenHint, isResume: false }, redirectTo);
}

// GET /auth/:uid. continues the authorization request after the interaction finished
async function resume(req, res) {
    res.set('cache-control', 'no-store');

    const [consumeError, interaction] = await safe(interactions.consume(req, res, { uid: req.params.uid, flow: 'auth' }));
    if (consumeError?.reason === BoxError.BAD_STATE) return await sendAuthorizationError(res, pageError('invalid_request', consumeError.message));
    if (consumeError) throw consumeError;

    const { params = {}, result } = interaction;
    const client = await clients.resolve(params.client_id || '');
    if (!client) return await sendAuthorizationError(res, pageError('invalid_client', 'client is invalid'));

    const redirectTo = { redirectUri: params.redirect_uri, state: params.state, responseMode: params.response_mode || defaultResponseMode(params.response_type) };

    let session = await oidcSession.forRequest(req);
    if (interaction.sessionUid && interaction.sessionUid !== session.payload.uid) {
        return await sendAuthorizationError(res, pageError('invalid_request', 'interaction session and authentication session mismatch'));
    }

    if (result?.error) return await sendAuthorizationError(res, { error: result.error, description: result.errorDescription, redirectTo });

    // the id_token_hint was verified by the request that started the interaction. only its subject is kept
    const idTokenHint = typeof interaction.idTokenHintSub === 'string' ? { sub: interaction.idTokenHintSub } : null;

    session = applyLogin(session, result);
    await authorizeWithSession(req, res, { client, params, session, result, idTokenHint, isResume: true }, redirectTo);
}

// error middleware of /auth: an error page, there is no telling whether the request was valid
async function errorHandler(error, req, res, next) {
    if (res.headersSent) return next(error);

    if (error?.type === 'entity.parse.failed' || error?.type === 'entity.too.large') return await sendAuthorizationError(res, pageError('invalid_request', 'could not parse the request body'));

    log('authorization error', error);
    await sendAuthorizationError(res, pageError('server_error', 'oops! something went wrong'));
}

export default {
    OPENID_GATED_PARAMETERS,
    verifyIdTokenHint,
    formPostPage,
    prepare,
    applyLogin,
    authorize,
    resume,
    errorHandler,
};
