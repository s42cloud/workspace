import appTokens from './apptokens.js';
import apps from './apps.js';
import BoxError from './boxerror.js';
import catalog from './catalog.js';
import constants from './constants.js';
import express from 'express';
import http from 'node:http';
import logger from './logger.js';
import safe from '@cloudron/safetydance';
import users from './users.js';
import util from 'node:util';
import { HttpError, HttpSuccess, lastMile } from '@cloudron/connect-lastmile';

const { log, trace } = logger('appbridge');

// The part of the box app bridge the s42 apps use (tegel appBridge). The box knows the calling app by its container IP.
// Here every app runs on 127.0.0.1, so each app gets its own bridge port (APP_BRIDGE_PORT_BASE + index in the catalog)
// and the port tells the caller.

const gServers = [];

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

function createApp(appId) {
    const app = express();
    app.disable('x-powered-by');

    const json = express.json({ strict: true, limit: '2mb' });

    app.post('/verify-app-password', json, verifyAppPassword(appId));
    app.post('/verify-app-token', json, verifyAppToken(appId));
    app.get('/default-app/:type', getDefaultApp);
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
}

async function stop() {
    for (const server of gServers.splice(0)) await util.promisify(server.close.bind(server))();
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
