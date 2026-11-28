import appTokens from './apptokens.js';
import apps from './apps.js';
import BoxError from './boxerror.js';
import catalog from './catalog.js';
import constants from './constants.js';
import dashboard from './dashboard.js';
import express from 'express';
import http from 'node:http';
import logger from './logger.js';
import mail from './mail.js';
import oidcServer from './oidcserver.js';
import safe from '@cloudron/safetydance';
import users from './users.js';
import util from 'node:util';
import { HttpError, HttpSuccess, lastMile } from '@cloudron/connect-lastmile';

const { log, trace } = logger('appbridge');

// The app bridge of the s42 apps (tegel appBridge). Every app runs on 127.0.0.1, so each app gets its own bridge port
// (APP_BRIDGE_PORT_BASE + index in the catalog) and the port tells the caller. The mail server checks logins on a
// listener of its own (MAIL_AUTH_PORT).

const gServers = [];
let gMailAuthServer = null;

function portFor(index) {
    return constants.APP_BRIDGE_PORT_BASE + index;
}

function originFor(index) {
    return `http://127.0.0.1:${portFor(index)}`;
}

// CalDAV, CardDAV and WebDAV. the password is an app password for the calling app
function verifyAppPassword(appId) {
    return async function (req, res, next) {
        const { identifier, password } = req.body || {};
        if (typeof identifier !== 'string' || identifier.length === 0) return next(new HttpError(400, 'identifier must be a non-empty string'));
        if (typeof password !== 'string' || password.length === 0) return next(new HttpError(400, 'password must be a non-empty string'));

        trace(`verifyAppPassword: ${appId} for ${identifier}`);

        let verifyFunc;
        if (identifier.startsWith('uid-')) verifyFunc = users.verifyWithId;
        else if (identifier.includes('@')) verifyFunc = users.verifyWithEmail;
        else verifyFunc = users.verifyWithUsername;

        const [error, user] = await safe(verifyFunc(identifier, password, users.SOURCE_APP, { skipTotpCheck: true, appId }));
        if (error?.reason === BoxError.INVALID_CREDENTIALS) return next(new HttpError(401, error.message));
        if (error?.reason === BoxError.NOT_FOUND) return next(new HttpError(401, 'Username and password does not match'));
        if (error) return next(new HttpError(500, error));
        if (!user) return next(new HttpError(401, 'Username and password does not match'));

        next(new HttpSuccess(200, { id: user.id, username: user.username, email: user.email, displayName: user.displayName }));
    };
}

// bearer app token for the calling app
function verifyAppToken(appId) {
    return async function (req, res, next) {
        const { token } = req.body || {};
        if (typeof token !== 'string' || token.length === 0) return next(new HttpError(400, 'token must be a non-empty string'));

        const now = new Date();
        const matches = await appTokens.findByHashedToken(token);
        const match = matches.find(row => row.identifiers.includes(appId) && (!row.expirationTime || new Date(row.expirationTime) > now));
        if (!match) return next(new HttpError(401, 'Token is not valid'));

        const user = await users.get(match.targetUserId);
        if (!user || !user.active) return next(new HttpError(401, 'Token is not valid'));

        await appTokens.updateLastUsedTime(match.id);

        next(new HttpSuccess(200, { id: user.id, username: user.username, email: user.email, displayName: user.displayName }));
    };
}

// the domain of the enabled app of a kind (contacts, calendar, files). empty for kinds that do not ship (meet, office, email)
async function getDefaultApp(req, res, next) {
    const entry = catalog.list().find(e => (e.kinds || []).includes(req.params.type));
    const app = entry ? await apps.get(entry.id) : null;
    next(new HttpSuccess(200, { domain: app?.enabled ? app.fqdn : '' }));
}

// IMAP, SMTP, POP3 and Sieve logins. The password is the user password, an app password for "mail" or, from the
// webmail app, an access token of the user exchanged for the mail server
async function verifyEmail(req, res, next) {
    const { email, password, service } = req.body || {};
    if (typeof email !== 'string' || email.length === 0) return next(new HttpError(400, 'email must be a non-empty string'));
    if (typeof password !== 'string' || password.length === 0) return next(new HttpError(400, 'password must be a non-empty string'));
    if (typeof service !== 'string' || service.length === 0) return next(new HttpError(400, 'service must be a non-empty string'));

    const parts = email.split('@');
    if (parts.length !== 2) return next(new HttpError(404, 'Invalid mailbox'));

    const mailbox = await mail.getMailbox(parts[0], parts[1]);
    if (!mailbox || !mailbox.active) return next(new HttpError(404, 'Mailbox not found'));
    if (service.toLowerCase() === 'pop3' && !mailbox.enablePop3) return next(new HttpError(403, 'POP3 is not enabled'));

    let user = await oidcServer.verifyAccessToken(password, oidcServer.MAIL_AUDIENCE);
    if (user && user.id !== mailbox.ownerId) user = null;
    if (!user) {
        const [error, result] = await safe(users.verifyWithId(mailbox.ownerId, password, users.SOURCE_MAIL, { skipTotpCheck: true }));
        if (error?.reason === BoxError.NOT_FOUND) return next(new HttpError(404, error.message));
        if (error?.reason === BoxError.INVALID_CREDENTIALS) return next(new HttpError(401, error.message));
        if (error) return next(new HttpError(500, error));
        user = result;
    }

    trace(`verifyEmail: ${user.username} for ${mailbox.name}@${mailbox.domain} (${service})`);
    next(new HttpSuccess(200, { id: user.id, username: user.username, email: user.email, displayName: user.displayName }));
}

// the user's access token, exchanged for the workspace
async function tokenAuth(req, res, next) {
    const [ scheme, accessToken ] = (req.headers.authorization || '').split(' ');
    if (!/^Bearer$/i.test(scheme) || !accessToken) return next(new HttpError(401, 'Token required'));

    const user = await oidcServer.verifyAccessToken(accessToken, await dashboard.getOrigin());
    if (!user) return next(new HttpError(401, 'Invalid token'));

    req.user = user;
    next();
}

async function listUserMailboxes(req, res, next) {
    next(new HttpSuccess(200, { mailboxes: await mail.listMailboxesByUserId(req.user.id) }));
}

// the user of tokenAuth must own the :name/:domain mailbox
async function authorizeMailbox(req, res, next) {
    const mailbox = await mail.getMailbox(req.params.name, req.params.domain);
    if (!mailbox || !mailbox.active || mailbox.ownerId !== req.user.id) return next(new HttpError(404, 'Mailbox not found'));
    req.mailbox = mailbox;
    next();
}

function proxyUserMailbox(method, suffix) {
    return async function (req, res, next) {
        const pathname = `/mail/${encodeURIComponent(req.mailbox.domain)}/mailboxes/${encodeURIComponent(req.mailbox.name)}/${suffix}`;
        const [error, response] = await safe(mail.request(method, pathname, { body: method === 'POST' ? req.body || {} : undefined }));
        if (error) return next(new HttpError(424, `Unable to connect to mailserver: ${error.message}`));
        if (response.status < 200 || response.status >= 300) return next(new HttpError(response.status, response.body.message || 'mail server error'));
        next(new HttpSuccess(200, response.body));
    };
}

async function getMailboxUsage(req, res, next) {
    const { name, domain, storageQuota } = req.mailbox;
    const address = `${name}@${domain}`;

    const [error, response] = await safe(mail.request('GET', '/usage', { query: { domain, mailbox: address } }));
    if (error) return next(new HttpError(424, `Unable to connect to mailserver: ${error.message}`));
    if (response.status < 200 || response.status >= 300) return next(new HttpError(response.status, response.body.message || 'mail server error'));

    next(new HttpSuccess(200, { diskSize: Number(response.body.usage?.[address]?.diskSize) || 0, storageQuota }));
}

function createApp(appId) {
    const app = express();
    app.disable('x-powered-by');

    const json = express.json({ strict: true, limit: '2mb' });

    app.post('/verify-app-password', json, verifyAppPassword(appId));
    app.post('/verify-app-token', json, verifyAppToken(appId));
    app.get('/default-app/:type', getDefaultApp);

    app.get('/user/mailboxes', tokenAuth, listUserMailboxes);
    app.get('/user/mailboxes/:name/:domain/spam_learn', tokenAuth, authorizeMailbox, proxyUserMailbox('GET', 'spam_learn'));
    app.get('/user/mailboxes/:name/:domain/usage', tokenAuth, authorizeMailbox, getMailboxUsage);
    app.get('/user/mailboxes/:name/:domain/spam_allowlist', tokenAuth, authorizeMailbox, proxyUserMailbox('GET', 'spam_allowlist'));
    app.post('/user/mailboxes/:name/:domain/spam_allowlist', json, tokenAuth, authorizeMailbox, proxyUserMailbox('POST', 'spam_allowlist'));
    app.get('/user/mailboxes/:name/:domain/spam_blocklist', tokenAuth, authorizeMailbox, proxyUserMailbox('GET', 'spam_blocklist'));
    app.post('/user/mailboxes/:name/:domain/spam_blocklist', json, tokenAuth, authorizeMailbox, proxyUserMailbox('POST', 'spam_blocklist'));

    app.use(function (req, res, next) { next(new HttpError(404, 'Not found')); });
    app.use(lastMile());

    return app;
}

function createMailAuthApp() {
    const app = express();
    app.disable('x-powered-by');

    app.post('/verify-email', express.json({ strict: true, limit: '2mb' }), verifyEmail);
    app.use(function (req, res, next) { next(new HttpError(404, 'Not found')); });
    app.use(lastMile());

    return app;
}

async function start() {
    const appList = await apps.list();

    for (const [ index, app ] of appList.entries()) {
        const server = http.createServer(createApp(app.id));
        await util.promisify(server.listen.bind(server))(portFor(index), '127.0.0.1');
        gServers.push(server);
    }

    log(`start: ${gServers.length} bridges from port ${portFor(0)}`);

    // the mail server container calls this at 172.18.0.1:3006 (compose.yaml publishes it there). local development
    // has no mail server, and the port is taken by the compose stack
    if (process.env.S42_DEV !== '1') {
        gMailAuthServer = http.createServer(createMailAuthApp());
        await util.promisify(gMailAuthServer.listen.bind(gMailAuthServer))(constants.MAIL_AUTH_PORT, '0.0.0.0');
        log(`start: mail logins on 0.0.0.0:${constants.MAIL_AUTH_PORT}`);
    }
}

async function stop() {
    for (const server of gServers.splice(0)) await util.promisify(server.close.bind(server))();
    if (gMailAuthServer) await util.promisify(gMailAuthServer.close.bind(gMailAuthServer))();
    gMailAuthServer = null;
}

// the bridge origin of an app, for CLOUDRON_APP_BRIDGE_ORIGIN
async function originForApp(appId) {
    const index = (await apps.list()).findIndex(app => app.id === appId);
    if (index === -1) throw new BoxError(BoxError.NOT_FOUND, 'app not found');
    return originFor(index);
}

export default {
    start,
    stop,
    originForApp,
};
