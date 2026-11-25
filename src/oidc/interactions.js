import apps from '../apps.js';
import assert from 'node:assert';
import AuditSource from '../auditsource.js';
import BoxError from '../boxerror.js';
import branding from '../branding.js';
import constants from '../constants.js';
import ejs from 'ejs';
import eventlog from '../eventlog.js';
import fs from 'node:fs';
import { grants, interactions as storedInteractions, sessions } from './records.js';
import { HttpError } from '@cloudron/connect-lastmile';
import { issuer } from './provider.js';
import logger from '../logger.js';
import loginTokens from '../login-tokens.js';
import oidcClients from '../oidcclients.js';
import oidcSession from './session.js';
import passkeys from '../passkeys.js';
import paths from '../paths.js';
import safe from '@cloudron/safetydance';
import settings from '../settings.js';
import users from '../users.js';
import util from './util.js';

const { log, trace } = logger('oidc/interactions');

// The interaction pages: login (password, totp, passkey or the one-time token of the first admin) and consent.
// /auth or /device starts an interaction and sends the browser to page(). The pages post to the other handlers, which
// finish the interaction with what the user did and send the browser back to /auth/:uid or /device/:uid.
// There is no real consent screen, the consent page submits itself, unless the user has no access to the app.
//
// An interaction is a pending authorization request (flow 'auth') or device approval (flow 'device') that needs the user
// to log in or to consent. The interaction pages finish it with a result, then the browser goes back to the resume url
// of its flow (/auth/:uid or /device/:uid). Its cookies tie it to the browser. See records.js for the record.

const PROMPTS = new Set([ 'login', 'consent' ]);

function resumeUrl(flow, uid) {
    return `${issuer.get()}/${flow}/${uid}`;
}

// stores the interaction and sets its cookies. returns the path of the interaction page.
// session is the login session of the browser, login a login that already happened earlier in this request
async function create(res, { flow, prompt, missingScopes, params, session, grantId, login, idTokenHintSub, deviceCode }) {
    assert.strictEqual(typeof res, 'object');
    assert(flow === 'auth' || flow === 'device');
    assert(prompt === 'login' || prompt === 'consent');
    assert.strictEqual(typeof params, 'object');
    assert.strictEqual(typeof session, 'object');

    const uid = util.newId();
    const fields = { jti: uid, flow, prompt, params };
    if (prompt === 'consent') fields.missingScopes = missingScopes || [];
    if (session.payload.accountId) Object.assign(fields, { sessionUid: session.payload.uid, accountId: session.payload.accountId });
    if (grantId) fields.grantId = grantId;
    if (login) fields.login = login;
    if (idTokenHintSub) fields.idTokenHintSub = idTokenHintSub;
    if (deviceCode) fields.deviceCode = deviceCode;

    const interaction = await storedInteractions.create(fields);

    const expires = new Date(interaction.exp * 1000);
    for (const [ name, path ] of Object.entries(oidcSession.interactionCookiePaths(uid, flow))) {
        oidcSession.setSignedCookie(res, name, uid, { path, expires });
    }

    return `${issuer.ROUTE_PREFIX}/interaction/${uid}`;
}

// the interaction of an interaction page request. uid is from the url and has to match the cookie.
// throws BAD_STATE if the browser has no valid interaction, e.g. because it expired
async function details(req, uid) {
    assert.strictEqual(typeof req, 'object');
    assert.strictEqual(typeof uid, 'string');

    const cookieUid = oidcSession.getSignedCookie(req, oidcSession.COOKIES.INTERACTION);
    if (!cookieUid) throw new BoxError(BoxError.BAD_STATE, 'interaction session id cookie not found');
    if (cookieUid !== uid) throw new BoxError(BoxError.BAD_STATE, 'interaction session id cookie mismatch');

    const interaction = await storedInteractions.get(uid);
    if (!interaction) throw new BoxError(BoxError.BAD_STATE, 'interaction session not found');
    if (!PROMPTS.has(interaction.prompt)) throw new BoxError(BoxError.BAD_STATE, 'interaction prompt is not supported');

    if (interaction.sessionUid) {
        const session = await sessions.findByUid(interaction.sessionUid);
        if (!session) throw new BoxError(BoxError.BAD_STATE, 'session not found');
        if (session.accountId !== interaction.accountId) throw new BoxError(BoxError.BAD_STATE, 'session principal changed');
    }

    return { ...interaction, uid: interaction.jti };
}

// records what the user did and returns the url to continue the request at. result is { login: { accountId, ghostLogin,
// appPasswordLogin } } after a login, { login, consent: { grantId } } after consent or { error, errorDescription }
async function finish(req, uid, result) {
    assert.strictEqual(typeof req, 'object');
    assert.strictEqual(typeof uid, 'string');
    assert.strictEqual(typeof result, 'object');

    const { uid: _, ...interaction } = await details(req, uid); // eslint-disable-line no-unused-vars
    await storedInteractions.update({ ...interaction, result });

    return resumeUrl(interaction.flow, uid);
}

// the interaction a request resumes. it is removed, so that it can only be resumed once
async function consume(req, res, { uid, flow }) {
    assert.strictEqual(typeof req, 'object');
    assert.strictEqual(typeof res, 'object');
    assert.strictEqual(typeof uid, 'string');
    assert(flow === 'auth' || flow === 'device');

    const cookieUid = oidcSession.getSignedCookie(req, oidcSession.COOKIES.RESUME);
    if (!cookieUid) throw new BoxError(BoxError.BAD_STATE, 'authorization request has expired');

    const interaction = await storedInteractions.get(cookieUid);
    if (!interaction || interaction.flow !== flow) throw new BoxError(BoxError.BAD_STATE, 'interaction session not found');
    if (cookieUid !== uid) throw new BoxError(BoxError.BAD_STATE, 'authorization session and cookie identifier mismatch');

    await storedInteractions.remove(uid);
    oidcSession.clearSignedCookie(res, oidcSession.COOKIES.RESUME, { path: oidcSession.interactionCookiePaths(uid, flow)[oidcSession.COOKIES.RESUME] });

    return interaction;
}

const interactions = {
    create,
    details,
    finish,
    consume,
};

// the html pages of the provider. the templates are built with the dashboard
const TEMPLATE_LOGIN = fs.readFileSync(paths.uiFile('oidc_login.html'), 'utf8');
const TEMPLATE_INTERACTION_CONFIRM = fs.readFileSync(paths.uiFile('oidc_interaction_confirm.html'), 'utf8');
const TEMPLATE_INTERACTION_ABORT = fs.readFileSync(paths.uiFile('oidc_interaction_abort.html'), 'utf8');
const TEMPLATE_ERROR = fs.readFileSync(paths.uiFile('oidc_error.html'), 'utf8');
const TEMPLATE_DEVICE_INPUT = fs.readFileSync(paths.uiFile('oidc_device_input.html'), 'utf8');
const TEMPLATE_DEVICE_CONFIRM = fs.readFileSync(paths.uiFile('oidc_device_confirm.html'), 'utf8');
const TEMPLATE_DEVICE_SUCCESS = fs.readFileSync(paths.uiFile('oidc_device_success.html'), 'utf8');

function demoLoginNote() {
    if (!constants.DEMO) return '';
    return `This is a demo. Username and password is "${constants.DEMO_USERNAME}"`;
}

// name and icon of the client the user logs into. the workspace itself if the client is not an app
async function brandingFor(app) {
    assert(app === null || typeof app === 'object');

    return {
        iconUrl: app ? app.iconUrl : '/icon.svg',
        footer: await branding.renderFooter(),
        language: await settings.get(settings.LANGUAGE_KEY),
        customCssUrl: branding.getCustomCssUrl(),
    };
}

async function loginPage({ client, app, urls }) {
    assert.strictEqual(typeof client, 'object');
    assert.strictEqual(typeof urls, 'object');

    const name = app ? (app.label || app.subdomain || app.fqdn) : (client.name || await branding.getWorkspaceName());
    return ejs.render(TEMPLATE_LOGIN, { ...await brandingFor(app), ...urls, name, note: demoLoginNote() });
}

// the consent page submits itself. without access to the app, the user can only abort
async function consent({ client, app, submitUrl, hasAccess }) {
    assert.strictEqual(typeof client, 'object');
    assert.strictEqual(typeof submitUrl, 'string');
    assert.strictEqual(typeof hasAccess, 'boolean');

    const name = app ? (app.label || app.fqdn) : (client.name || '');
    return ejs.render(hasAccess ? TEMPLATE_INTERACTION_CONFIRM : TEMPLATE_INTERACTION_ABORT, { ...await brandingFor(app), name, submitUrl });
}

async function errorPage(errorMessage) {
    assert.strictEqual(typeof errorMessage, 'string');

    trace(`error: ${errorMessage}`);

    return ejs.render(TEMPLATE_ERROR, {
        iconUrl: '/icon.svg',
        name: await branding.getWorkspaceName(),
        errorMessage,
        footer: await branding.renderFooter(),
        language: await settings.get(settings.LANGUAGE_KEY),
        customCssUrl: branding.getCustomCssUrl(),
    });
}

// the device flow pages. the form html comes from oidc/device.js
async function deviceInput({ message, form }) {
    return ejs.render(TEMPLATE_DEVICE_INPUT, { name: await branding.getWorkspaceName(), message, form, customCssUrl: branding.getCustomCssUrl() });
}

async function deviceConfirm({ clientName, userCode, form }) {
    return ejs.render(TEMPLATE_DEVICE_CONFIRM, { name: await branding.getWorkspaceName(), clientName, userCode, form, customCssUrl: branding.getCustomCssUrl() });
}

async function deviceSuccess() {
    return ejs.render(TEMPLATE_DEVICE_SUCCESS, { name: await branding.getWorkspaceName(), customCssUrl: branding.getCustomCssUrl() });
}

const pages = {
    login: loginPage,
    consent,
    error: errorPage,
    deviceInput,
    deviceConfirm,
    deviceSuccess,
};

// an interaction that is gone or belongs to another browser is the client's fault, anything else is ours
function interactionHttpError(error) {
    return new HttpError(error.reason === BoxError.BAD_STATE ? 400 : 500, error.message);
}

// middleware that puts the interaction of the request into req.oidcInteraction
async function loadInteraction(req, res, next) {
    const [error, interactionDetails] = await safe(interactions.details(req, req.params.uid));
    if (error) return next(interactionHttpError(error));

    req.oidcInteraction = interactionDetails;
    next();
}

async function page(req, res) {
    const [detailsError, interactionDetails] = await safe(interactions.details(req, req.params.uid));
    if (detailsError) return res.send(await pages.error('Invalid session'));

    const { uid, prompt, params, accountId } = interactionDetails;

    const client = await oidcClients.get(params.client_id);
    if (!client) return res.send(await pages.error('Client not found'));

    const app = client.appId ? await apps.get(client.appId) : null;
    if (client.appId && !app) return res.send(await pages.error('App not found'));

    res.set('Content-Type', 'text/html');

    const interactionUrl = `${issuer.ROUTE_PREFIX}/interaction/${uid}`;

    if (prompt === 'login') {
        const urls = { submitUrl: `${interactionUrl}/login`, passkeyAuthOptionsUrl: `${interactionUrl}/passkey_auth_options`, passkeyLoginUrl: `${interactionUrl}/passkey_login` };
        return res.send(await pages.login({ client, app, urls }));
    } else if (prompt === 'consent') {
        // check if user has access to the app if client refers to an app
        const hasAccess = app ? apps.canAccess(app, await users.getByUsername(accountId)) : true;
        const submitUrl = `${interactionUrl}/${hasAccess ? 'confirm' : 'abort'}`;
        return res.send(await pages.consent({ client, app, submitUrl, hasAccess }));
    }

    return res.send(await pages.error('Invalid session'));
}

async function passwordLogin(req, res, next) {
    const interactionDetails = req.oidcInteraction;
    const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress || null;
    const clientId = interactionDetails.params.client_id;

    trace(`passwordLogin: for OpenID client ${clientId} from ${ip}`);

    if (req.body.autoLoginToken) { // auto login for first admin/owner
        if (typeof req.body.autoLoginToken !== 'string') return next(new HttpError(400, 'autoLoginToken must be string if provided'));

        const token = await loginTokens.getByAccessToken(req.body.autoLoginToken);
        if (!token) return next(new HttpError(401, 'No such token'));

        const user = await users.get(token.userId);
        if (!user) return next(new HttpError(401, 'User not found'));
        if (!user.active) return next(new HttpError(401, 'User is disabled'));

        const result = { login: { accountId: user.username } };

        const [interactionFinishError, redirectTo] = await safe(interactions.finish(req, req.params.uid, result));
        if (interactionFinishError) return next(new HttpError(500, interactionFinishError));

        await loginTokens.delByAccessToken(req.body.autoLoginToken); // clear token as it is one-time use

        return res.status(200).send({ redirectTo });
    }

    if (!req.body.username || typeof req.body.username !== 'string') return next(new HttpError(400, 'A username must be non-empty string'));
    if (!req.body.password || typeof req.body.password !== 'string') return next(new HttpError(400, 'A password must be non-empty string'));
    if ('totpToken' in req.body && typeof req.body.totpToken !== 'string') return next(new HttpError(400, 'totpToken must be a string'));
    if ('passkeyResponse' in req.body && typeof req.body.passkeyResponse !== 'object') return next(new HttpError(400, 'passkeyResponse must be an object'));

    const { username, password, totpToken, passkeyResponse } = req.body;

    const verifyFunc = username.indexOf('@') === -1 ? users.verifyWithUsername : users.verifyWithEmail;

    const client = await oidcClients.get(clientId);
    // App-tied clients use SOURCE_OIDC so verify() can match an app password for that app.
    // The interaction rejects every app password. Custom clients and cid-webadmin stay SOURCE_WEBADMIN.
    const source = client?.appId ? users.SOURCE_OIDC : users.SOURCE_WEBADMIN;
    const verifyOptions = { totpToken, passkeyResponse, skipTotpCheck: false };
    if (source === users.SOURCE_OIDC) verifyOptions.appId = client.appId;

    const [verifyError, user] = await safe(verifyFunc(username, password, source, verifyOptions));
    if (verifyError?.reason === BoxError.TWO_FACTOR_REQUIRED) return res.status(200).send(verifyError.challenge);
    if (verifyError?.reason === BoxError.INVALID_CREDENTIALS) return next(new HttpError(401, verifyError.message));
    if (verifyError?.reason === BoxError.NOT_FOUND) return next(new HttpError(401, 'Username and password does not match'));
    if (verifyError) return next(new HttpError(500, verifyError));
    if (!user) return next(new HttpError(401, 'Username and password does not match'));
    if (user.appPasswordLogin) return next(new HttpError(401, 'App passwords cannot be used for OpenID login'));

    // the flags are carried to the consent interaction, which records the login event
    const result = { login: { accountId: user.username, ghostLogin: !!user.ghostLogin, appPasswordLogin: !!user.appPasswordLogin } };

    const [interactionFinishError, redirectTo] = await safe(interactions.finish(req, req.params.uid, result));
    if (interactionFinishError) return next(new HttpError(500, interactionFinishError));

    res.status(200).send({ redirectTo });
}

async function passkeyAuthOptions(req, res, next) {
    const { uid } = req.oidcInteraction;

    const [error, options] = await safe(passkeys.getDiscoverableAuthOptions(uid));
    if (error) return next(new HttpError(500, error));

    res.status(200).send(options);
}

async function passkeyLogin(req, res, next) {
    if (!req.body.passkeyResponse || typeof req.body.passkeyResponse !== 'object') return next(new HttpError(400, 'passkeyResponse must be an object'));

    const { uid } = req.oidcInteraction;

    const [verifyError, result] = await safe(passkeys.verifyDiscoverableAuth(uid, req.body.passkeyResponse));
    if (verifyError) {
        trace(`passkeyLogin: passkey verification failed: ${verifyError.message}`);
        return next(new HttpError(401, 'Passkey verification failed'));
    }

    const user = await users.get(result.userId);
    if (!user) return next(new HttpError(401, 'User not found'));
    if (!user.active) return next(new HttpError(401, 'User is not active'));
    if (user.source === constants.USER_SOURCE_LDAP) return next(new HttpError(401, 'LDAP users cannot login using passkey'));

    const interactionResult = { login: { accountId: user.username } };

    const [interactionFinishError, redirectTo] = await safe(interactions.finish(req, req.params.uid, interactionResult));
    if (interactionFinishError) return next(new HttpError(500, interactionFinishError));

    res.status(200).send({ redirectTo });
}

async function confirm(req, res, next) {
    const { grantId, uid, prompt, missingScopes, params, accountId, login } = req.oidcInteraction;

    trace(`confirm: uid:${uid} prompt:${prompt} accountId:${accountId}`);

    // only the consent page posts here. a login interaction must not be finished without a login
    if (prompt !== 'consent') return next(new HttpError(400, 'interaction is not a consent prompt'));

    const client = await oidcClients.get(params.client_id);
    if (!client) return next(new Error('Client not found'));

    const user = await users.getByUsername(accountId);
    if (!user) return next(new Error('User not found'));
    user.ghostLogin = !!login?.ghostLogin; // restore ghost flag. login is empty if the user had a session already
    user.appPasswordLogin = !!login?.appPasswordLogin;

    // Check if user has access to the app if client refers to an app
    if (client.appId) {
        const app = await apps.get(client.appId);
        if (!app) return next(new Error('App not found'));

        if (!apps.canAccess(app, user)) {
            const result = { error: 'access_denied', errorDescription: 'User has no access to this app' };
            return res.redirect(303, await interactions.finish(req, uid, result));
        }
    }

    // just confirm everything
    const consentGrantId = await grants.confirm({ grantId: grantId || null, accountId, clientId: params.client_id, scope: missingScopes || [] });

    // create login event
    const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress || null;
    const userAgent = req.headers['user-agent'] || '';
    const auditSource = AuditSource.fromOidcRequest(req);

    await eventlog.add(eventlog.loginAction(user), auditSource, { userId: user.id, user: users.removePrivateFields(user), appId: client.appId || null });
    await safe(users.notifyLoginLocation(user, ip, userAgent, auditSource), { debug: log });

    // a login earlier in this request stays part of the result
    const result = { consent: { grantId: consentGrantId } };
    if (login) result.login = login;
    res.redirect(303, await interactions.finish(req, uid, result));
}

async function abort(req, res, next) {
    const result = { error: 'access_denied', errorDescription: 'End-User aborted interaction' };
    const [error, returnTo] = await safe(interactions.finish(req, req.params.uid, result));
    if (error) return next(interactionHttpError(error));

    res.redirect(303, returnTo);
}

const login = {
    page,
    loadInteraction,
    passwordLogin,
    passkeyAuthOptions,
    passkeyLogin,
    confirm,
    abort,
};

export { interactions, login, pages };

export default interactions;
