import authorize from './authorize.js';
import crypto from 'node:crypto';
import BoxError from '../boxerror.js';
import { deviceCodes, grants } from './records.js';
import { HttpSuccess } from '@cloudron/connect-lastmile';
import http, { clients } from './http.js';
import interactions, { pages } from './interactions.js';
import { issuer } from './provider.js';
import logger from '../logger.js';
import oidcClients from '../oidcclients.js';
import oidcSession from './session.js';
import safe from '@cloudron/safetydance';
import util from './util.js';

const { log } = logger('oidc/device');
// OAuth 2.0 Device Authorization Grant (RFC 8628). The cli gets a device code and a user code. The user enters the
// user code on /device, logs in and consents through the usual interactions, and the cli polls the token endpoint.

const DEVICE_CODE_GRANT_TYPE = util.DEVICE_CODE_GRANT_TYPE;
const USER_CODE_CHARSET = 'BCDFGHJKLMNPQRSTVWXZ'; // base-20, no vowels so that no words are spelled
const USER_CODE_MASK = '****-****';
const XSRF_COOKIE = '_device_xsrf';

const PARAMETERS = [
    'acr_values', 'claims_locales', 'client_id', 'display', 'id_token_hint', 'login_hint', 'max_age', 'nonce',
    'registration', 'request', 'request_uri', 'resource', 'scope', 'ui_locales',
];

function generateUserCode() {
    return USER_CODE_MASK.split('').map(c => c === '*' ? USER_CODE_CHARSET[crypto.randomInt(USER_CODE_CHARSET.length)] : c).join('');
}

// user codes are stored without the mask and upper case. what the user enters is normalized the same way
function normalizeUserCode(input) {
    return input.replace(/[a-z]/g, c => c.toUpperCase()).replace(/\W/g, '');
}

function maskUserCode(normalized) {
    const chars = normalized.split('');
    return USER_CODE_MASK.split('').map(c => c === '*' ? chars.shift() : c).join('');
}

function inputForm(action, xsrf, userCode) {
    return `<form id="op.deviceInputForm" novalidate method="post" action="${action}">
  <input type="hidden" name="xsrf" value="${xsrf}"/>
  <input
    ${userCode ? `value="${util.htmlSafe(userCode)}" ` : ''}type="text" name="user_code" placeholder="Enter code" onfocus="this.select(); this.onfocus = undefined;" autofocus autocomplete="off"></input>
  </form>`;
}

function confirmForm(action, xsrf, userCode) {
    return `<form id="op.deviceConfirmForm" method="post" action="${action}">
<input type="hidden" name="xsrf" value="${xsrf}"/>
<input type="hidden" name="user_code" value="${util.htmlSafe(userCode)}"/>
<input type="hidden" name="confirm" value="yes"/>
</form>`;
}

// the forms of the device pages carry a random value that has to match a signed cookie
function newXsrf(res) {
    const xsrf = crypto.randomBytes(24).toString('hex');
    oidcSession.setSignedCookie(res, XSRF_COOKIE, xsrf, { path: `${issuer.ROUTE_PREFIX}/device`, expires: new Date(Date.now() + util.TTL.Interaction * 1000) });
    return xsrf;
}

// returns true if the xsrf value of the form matches the cookie
function checkXsrf(req, xsrf) {
    const expected = oidcSession.getSignedCookie(req, XSRF_COOKIE);
    if (!expected) return false;

    const a = Buffer.from(expected), b = Buffer.from(xsrf || '');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const MESSAGES = {
    enter: '<p>Enter the code displayed on your device</p>',
    incorrect: '<p class="red">The code you entered is incorrect. Try again</p>',
    aborted: '<p class="red">The sign-in request was interrupted</p>',
    error: '<p class="red">There was an error processing your request</p>',
};

// the code input page, also to show what went wrong. userCode is filled into the form again
async function renderInput(res, { message = 'enter', userCode, status = 200 } = {}) {
    const xsrf = newXsrf(res);
    res.status(status).type('html').send(await pages.deviceInput({ message: MESSAGES[message], form: inputForm(`${issuer.get()}/device`, xsrf, userCode) }));
}

// POST /device/auth. https://datatracker.ietf.org/doc/html/rfc8628#section-3.1. the client is authenticated by middleware
async function deviceAuthorization(req, res, next) {
    const client = req.oidcClient;
    if (!client.grantTypes.includes(DEVICE_CODE_GRANT_TYPE)) return http.sendError(res, 'unauthorized_client', 'requested grant type is not allowed for this client');

    const { params, error: paramsError } = http.readParams(req.body, PARAMETERS);
    if (paramsError) return http.sendError(res, 'invalid_request', paramsError);
    params.client_id = client.id;

    if (params.request !== undefined) return http.sendError(res, 'request_not_supported', 'request parameter is not supported');
    if (params.request_uri !== undefined) return http.sendError(res, 'request_uri_not_supported', 'request_uri parameter is not supported');
    if (params.registration !== undefined) return http.sendError(res, 'registration_not_supported', 'registration parameter is not supported');

    if (!util.isValidScope(params.scope)) return http.sendError(res, 'invalid_scope', 'scope contains invalid characters');
    const scopes = [ ...new Set(params.scope?.split(' ')) ].filter(s => s !== 'offline_access' || client.grantTypes.includes('refresh_token'));
    if (scopes.length) params.scope = scopes.join(' ');
    else delete params.scope;

    if (!scopes.includes('openid')) {
        const gated = authorize.OPENID_GATED_PARAMETERS.find(p => params[p] !== undefined);
        if (gated) return http.sendError(res, 'invalid_request', `openid scope must be requested when using the ${gated} parameter`);
    }
    if (params.resource !== undefined) return http.sendError(res, 'invalid_target', 'resource indicator is missing, or unknown');
    if (params.max_age !== undefined && !/^\d+$/.test(params.max_age)) return http.sendError(res, 'invalid_request', 'invalid max_age parameter value');
    if (params.id_token_hint !== undefined && !await authorize.verifyIdTokenHint(params.id_token_hint, client)) return http.sendError(res, 'invalid_request', 'could not validate id_token_hint');

    const userCode = generateUserCode();
    const code = await deviceCodes.issue({ clientId: client.id, userCode: normalizeUserCode(userCode), params, deviceInfo: { ip: req.ip, ua: req.get('user-agent') } });

    next(new HttpSuccess(200, {
        device_code: code.jti,
        user_code: userCode,
        verification_uri: `${issuer.get()}/device`,
        verification_uri_complete: `${issuer.get()}/device?${new URLSearchParams({ user_code: userCode })}`,
        expires_in: util.TTL.DeviceCode,
    }));
}

// the device code is approved. the cli gets its tokens on the next poll
async function approve(res, { code, params, session, grant }) {
    const requestedScopes = new Set((params.scope || '').split(' ').filter(Boolean));

    Object.assign(code, {
        accountId: session.payload.accountId,
        authTime: session.payload.loginTs,
        grantId: grant.jti,
        scope: grants.scopeFiltered(grant, requestedScopes),
        sessionUid: session.payload.uid,
    });
    if (params.max_age !== undefined) code.claims = { id_token: { auth_time: { essential: true } } };
    if (!requestedScopes.has('offline_access')) code.expiresWithSession = true; // without offline_access, the tokens end with the login session

    await deviceCodes.update(code);
    await oidcSession.persist(res, session);

    res.status(200).type('html').send(await pages.deviceSuccess());
}

// records a failed device authorization on the code, so that the polling cli gets the error, and tells the user
async function fail(res, code, error, description) {
    await deviceCodes.update({ ...code, error, errorDescription: description });

    if (error === 'access_denied') return await renderInput(res, { message: 'aborted' });
    await renderInput(res, { message: 'error', status: error === 'server_error' ? 500 : 400 });
}

// login and consent for an approved user code, then the success page
async function authorizeDevice(res, { code, session, result, isResume }) {
    const client = await clients.resolve(code.clientId);
    if (!client) return await fail(res, code, 'invalid_client', 'client is invalid');

    const params = code.params || {};
    const { destination, grant, error } = await authorize.prepare(res, { client, params, session, result, idTokenHint: null, isResume, flow: 'device', deviceCode: code.jti });
    if (error) return await fail(res, code, error.error, error.description);
    if (destination) return res.redirect(303, destination);

    await approve(res, { code, params, session, grant });
}

// the device code of what the user entered, if it can still be approved. null otherwise
async function findByUserCode(userCode) {
    if (!userCode) return null;

    const code = await deviceCodes.findByUserCode(normalizeUserCode(userCode));
    if (!code || code.exp <= util.epochTime()) return null;
    if (code.error || code.accountId || code.inFlight) return null;
    return code;
}

// GET /device. the code input page. verification_uri_complete has the user code and goes straight to the confirmation
async function verificationPage(req, res) {
    res.set('cache-control', 'no-store');

    const userCode = typeof req.query.user_code === 'string' ? req.query.user_code : '';
    if (!userCode) return await renderInput(res);

    const xsrf = newXsrf(res);
    res.status(200).type('html').send(authorize.formPostPage(`${issuer.get()}/device`, { xsrf, user_code: userCode }));
}

// POST /device. the user entered a code (shows the confirmation), confirmed it (starts login) or aborted
async function verify(req, res) {
    res.set('cache-control', 'no-store');

    const { params, error: paramsError } = http.readParams(req.body, [ 'xsrf', 'user_code', 'confirm', 'abort' ]);
    if (paramsError || !checkXsrf(req, params.xsrf)) return await renderInput(res, { message: 'error', status: 400 });

    const code = await findByUserCode(params.user_code);
    if (!code) return await renderInput(res, { message: 'incorrect', userCode: params.user_code });

    if (params.abort) {
        await deviceCodes.update({ ...code, error: 'access_denied', errorDescription: 'End-User aborted interaction' });
        return await renderInput(res, { message: 'aborted' });
    }

    if (!params.confirm) {
        const client = await clients.resolve(code.clientId);
        if (!client) return await renderInput(res, { message: 'error', status: 400 });

        // only special case the cli to avoid dumping the internal cid
        const clientName = client.id === oidcClients.ID_CLI ? 'CLI' : client.id;
        const form = confirmForm(`${issuer.get()}/device`, params.xsrf, params.user_code);
        return res.status(200).type('html').send(await pages.deviceConfirm({ clientName, userCode: maskUserCode(code.userCode), form }));
    }

    code.inFlight = true;
    await deviceCodes.update(code);
    oidcSession.clearSignedCookie(res, XSRF_COOKIE, { path: `${issuer.ROUTE_PREFIX}/device` });

    await authorizeDevice(res, { code, session: await oidcSession.forRequest(req), result: null, isResume: false });
}

// GET /device/:uid. continues after the login or consent interaction
async function resume(req, res) {
    res.set('cache-control', 'no-store');

    const [consumeError, interaction] = await safe(interactions.consume(req, res, { uid: req.params.uid, flow: 'device' }));
    if (consumeError?.reason === BoxError.BAD_STATE) return await renderInput(res, { message: 'error', status: 400 });
    if (consumeError) throw consumeError;

    const found = interaction.deviceCode ? await deviceCodes.find(interaction.deviceCode) : null;
    const code = found?.code;
    if (!code || code.exp <= util.epochTime() || code.error || code.accountId) return await renderInput(res, { message: 'error' });

    let session = await oidcSession.forRequest(req);
    if (interaction.sessionUid && interaction.sessionUid !== session.payload.uid) return await renderInput(res, { message: 'error', status: 400 });

    const { result } = interaction;
    if (result?.error) return await fail(res, code, result.error, result.errorDescription);

    session = authorize.applyLogin(session, result);
    await authorizeDevice(res, { code, session, result, isResume: true });
}

// error middleware of the device pages
async function errorHandler(error, req, res, next) {
    if (res.headersSent) return next(error);

    log('device flow error', error);
    await renderInput(res, { message: 'error', status: 500 });
}

export default {
    normalizeUserCode,
    deviceAuthorization,
    verificationPage,
    verify,
    resume,
    errorHandler,
};
