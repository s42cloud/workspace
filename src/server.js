#!/usr/bin/env node

import admin from './routes/admin.js';
import appbridge from './appbridge.js';
import apps from './apps.js';
import AuditSource from './auditsource.js';
import catalog from './catalog.js';
import constants from './constants.js';
import crypto from 'node:crypto';
import database from './database.js';
import dashboard from './dashboard.js';
import express from 'express';
import fs from 'node:fs';
import workspaceauth from './workspaceauth.js';
import logger from './logger.js';
import { accessTokens } from './oidc/records.js';
import oidcClients from './oidcclients.js';
import oidcServer from './oidcserver.js';
import path from 'node:path';
import paths from './paths.js';
import profile from './routes/profile.js';
import runtime from './runtime.js';
import safe from '@cloudron/safetydance';
import scimServer from './scimserver.js';
import session from 'express-session';
import SessionFileStore from 'session-file-store';
import settings from './settings.js';
import supervisor from './supervisorclient.js';
import users from './users.js';
import workspace from './workspace.js';
import { HttpError, lastMile } from '@cloudron/connect-lastmile';

const { log } = logger('server');
const { handler } = profile;

// The workspace: the dashboard and setup wizard on port 3000. In the same process run the OpenID provider (3001, below
// /openid of hub.<domain>), the SCIM server for the apps (3002) and their app bridges (3100+).

async function sessionSecret() {
    let secret = await settings.get(settings.SESSION_SECRET_KEY);
    if (!secret) {
        secret = crypto.randomBytes(64).toString('hex');
        await settings.set(settings.SESSION_SECRET_KEY, secret);
    }
    return secret;
}

// puts the active user of the session into req.user
async function loadUser(req, res, next) {
    if (req.session?.userId) {
        const user = await users.get(req.session.userId);
        if (user && user.active) req.user = user;
        else delete req.session.userId;
    }
    next();
}

function requireAuth(req, res, next) {
    if (!req.user) return next(new HttpError(401, 'Not authenticated'));
    next();
}

function requireAdmin(req, res, next) {
    if (!req.user) return next(new HttpError(401, 'Not authenticated'));
    if (!users.isAdmin(req.user)) return next(new HttpError(403, 'Admins only'));
    next();
}

function nonEmptyString(value) {
    return typeof value === 'string' && !!value.trim();
}

function regenerate(req) {
    return new Promise((resolve, reject) => req.session.regenerate(error => error ? reject(error) : resolve()));
}

async function signIn(req, user, sid) {
    await regenerate(req);
    req.session.userId = user.id;
    if (sid) req.session.sid = sid;
}

// a workspace with a domain is only served on hub.<domain>
async function isWorkspaceHost(req) {
    const { fqdn } = await dashboard.getLocation();
    return !fqdn || req.hostname === fqdn;
}

async function appsForUser(user) {
    const processes = supervisor.isAvailable() ? await supervisor.getStatus() : [];

    return (await apps.list()).filter(app => app.enabled && app.fqdn && apps.canAccess(app, user)).map(function (app) {
        const process = processes.find(p => p.name === `app-${app.id}`);
        const running = !supervisor.isAvailable() || process?.state === 'running';
        return {
            id: app.id,
            label: app.label,
            name: app.label,
            fqdn: app.fqdn,
            location: app.origin,
            iconUrl: app.iconUrl,
            installationState: 'installed',
            runState: 'running',
            health: running ? 'healthy' : 'unhealthy',
        };
    });
}

function iconFile(appId) {
    for (const name of [ 'logo.png', 'logo.svg' ]) {
        const file = path.join(paths.APPS_CODE_DIR, appId, name);
        if (fs.existsSync(file)) return file;
    }
    return null;
}

// a tiny page on hub.<domain> that hands the one-time token of the setup to the login page. The token is in the
// fragment, which never reaches a server or a log
const FIRST_LOGIN_PAGE = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Signing in</title></head><body><script>
var token = decodeURIComponent(window.location.hash.slice(1));
if (token) localStorage.s42FirstTimeToken = token;
window.location.replace('/auth/login');
</script></body></html>`;

function createApp(secret) {
    const app = express();
    app.disable('x-powered-by');
    app.set('trust proxy', 'loopback');
    app.set('query parser', 'simple');

    app.use(function (req, res, next) {
        res.setHeader('X-Frame-Options', 'DENY');
        res.setHeader('Content-Security-Policy', 'frame-ancestors \'none\'');
        next();
    });

    app.get('/api/healthcheck', (req, res) => res.json({ status: 'ok' }));

    // the avatar of a user, by id. it is the picture claim of the OpenID provider, so apps load it without a session
    app.get('/api/v1/profile/avatar/:id', handler(async function (req, res) {
        const user = await users.get(req.params.id);
        const avatar = user ? await users.getAvatar(user) : null;
        res.set('Cache-Control', 'public, max-age=300');
        if (!avatar) return res.type('image/png').sendFile(path.join(paths.CODE_DIR, 'src', 'avatar.png'));
        res.type(avatar.contentType).send(avatar.buffer);
    }));

    // the profile for apps, with the user's access token of the app (or one exchanged for the workspace) as bearer
    app.get('/api/v1/profile', handler(async function (req, res) {
        const [ scheme, token ] = (req.headers.authorization || '').split(' ');
        if (!/^Bearer$/i.test(scheme) || !token) throw new HttpError(401, 'Token required');

        let username = null;
        const accessToken = await accessTokens.find(token);
        // login tokens of the workspace client are the one-time tokens of the setup, not credentials for this
        if (accessToken && accessToken.clientId !== oidcClients.ID_WORKSPACE) username = accessToken.accountId;
        if (!username) username = (await oidcServer.verifyAccessToken(token, await dashboard.getOrigin()))?.username || null;

        const user = username ? await users.getByUsername(username) : null;
        if (!user || !user.active) throw new HttpError(401, 'Invalid token');

        const { id, email, fallbackEmail, displayName, role, hasAvatar, totpEnabled } = users.removePrivateFields(user);
        res.json({ id, username: user.username, email, fallbackEmail, displayName, role, hasAvatar, twoFactorAuthenticationEnabled: totpEnabled, source: '' });
    }));

    app.get('/api/apps/:id/icon', function (req, res) {
        const file = catalog.get(req.params.id) && iconFile(req.params.id);
        if (!file) return res.status(404).end();
        res.set('Cache-Control', 'public, max-age=3600').sendFile(file);
    });

    const FileStore = SessionFileStore(session);
    fs.mkdirSync(paths.SESSIONS_DIR, { recursive: true });
    app.use(session({
        name: 's42.workspace',
        secret,
        store: new FileStore({ path: paths.SESSIONS_DIR, logFn: () => {} }),
        resave: false,
        saveUninitialized: false,
        rolling: true,
        proxy: true,
        cookie: { secure: 'auto', httpOnly: true, sameSite: 'lax', maxAge: 14 * 24 * 60 * 60 * 1000 },
    }));

    // with a domain the workspace lives on https://hub.<domain>. The IP only serves the status the setup page polls
    app.use(handler(async function (req, res, next) {
        const { fqdn } = await dashboard.getLocation();
        if (!fqdn || req.hostname === fqdn) return next();
        if ([ '/api/config', '/api/setup', '/api/setup/certificate', '/api/healthcheck' ].includes(req.path)) return next();
        if (req.method === 'GET' && !req.path.startsWith('/api/')) return res.redirect(`https://${fqdn}${req.originalUrl}`);
        res.status(421).json({ message: `Use https://${fqdn}` });
    }));

    app.use(express.json({ limit: '10mb' }));
    app.use(handler(loadUser));

    app.get('/api/config', handler(async function (req, res) {
        const config = await workspace.getConfig();
        res.json({ name: config.name, domain: config.domain, workspaceOrigin: config.workspaceOrigin, setupStep: await workspace.getSetupStep() });
    }));

    // the setup wizard. step 'admin' creates the owner and signs them in, then the owner sets the domain (admin api)
    app.get('/api/setup', handler(async function (req, res) {
        res.json({ step: await workspace.getSetupStep(), serverHost: req.hostname, signedIn: !!req.user });
    }));

    // true once the proxy serves a valid certificate for hub.<domain>
    app.get('/api/setup/certificate', handler(async function (req, res) {
        const { fqdn } = await dashboard.getLocation();
        const certificates = fqdn ? await workspace.getCertificates() : [];
        res.json({ workspaceOrigin: await dashboard.getOrigin(), ready: !!certificates.find(c => c.host === fqdn)?.valid });
    }));

    app.post('/api/setup/admin', handler(async function (req, res) {
        const { username, password, email, displayName } = req.body || {};
        if (!nonEmptyString(username) || !nonEmptyString(password) || !nonEmptyString(email)) throw new HttpError(400, 'username, password and email are required');
        if (displayName !== undefined && typeof displayName !== 'string') throw new HttpError(400, 'displayName must be a string');

        const id = await users.createOwner(email.trim(), username.trim(), password, (displayName || '').trim(), new AuditSource('setup', null, req.ip));
        await signIn(req, await users.get(id));
        res.status(201).json({ id });
    }));

    // login with username and password. only while there is no domain, after that the OpenID provider does this
    app.post('/api/auth/login', handler(async function (req, res) {
        if (await dashboard.getDomain()) throw new HttpError(409, 'Use the OpenID login');

        const { username, password, totpToken } = req.body || {};
        if (!nonEmptyString(username) || !nonEmptyString(password)) throw new HttpError(400, 'username and password are required');

        const verifyFunc = username.includes('@') ? users.verifyWithEmail : users.verifyWithUsername;
        const [error, user] = await safe(verifyFunc(username.trim(), password, users.SOURCE_WEBADMIN, { totpToken: totpToken || undefined }));
        if (error?.challenge) return res.status(200).json(error.challenge);
        if (error || !user) throw new HttpError(401, 'Username and password do not match');

        await signIn(req, user);
        res.json({ ok: true });
    }));

    app.get('/auth/login', handler(async function (req, res) {
        const origin = await dashboard.getOrigin();
        if (!origin) return res.redirect('/');
        if (!await isWorkspaceHost(req)) return res.redirect(`${origin}/auth/login`);

        const url = await workspaceauth.authorizationUrl(req.session);
        req.session.save(() => res.redirect(url));
    }));

    app.get('/auth/callback', handler(async function (req, res) {
        const [error, claims] = await safe(workspaceauth.callback(req.session, req.originalUrl));
        if (error) {
            log('callback failed:', error.message);
            return res.redirect('/?error=auth_failed');
        }

        const user = await users.getByUsername(claims.sub);
        if (!user || !user.active) return res.redirect('/?error=auth_failed');

        await signIn(req, user, claims.sid);
        req.session.save(() => res.redirect('/'));
    }));

    app.get('/auth/first-login', (req, res) => res.type('html').send(FIRST_LOGIN_PAGE));

    app.get('/auth/logout', handler(async function (req, res) {
        const sid = req.session?.sid;
        if (sid) await safe(oidcServer.revokeBySessionUid(sid));
        req.session.destroy(() => res.redirect('/'));
    }));

    app.use('/api/me', requireAuth, profile.create());

    app.get('/api/apps', requireAuth, handler(async function (req, res) {
        res.json({ apps: await appsForUser(req.user) });
    }));

    app.use('/api/admin', requireAdmin, admin.create());

    app.use(express.static(paths.FRONTEND_DIST, { index: false }));

    app.get('/{*path}', function (req, res) {
        if (req.path.startsWith('/api/') || req.path.startsWith('/auth/')) return res.status(404).json({ message: 'Not found' });
        res.sendFile(path.join(paths.FRONTEND_DIST, 'index.html'));
    });

    app.use(lastMile());

    return app;
}

async function cleanup() {
    await safe(oidcServer.cleanupExpired(), { debug: log });
}

async function start() {
    await database.initialize();

    await oidcServer.start();
    await scimServer.start();
    await appbridge.start();

    const app = createApp(await sessionSecret());
    await new Promise(resolve => app.listen(constants.WORKSPACE_PORT, '127.0.0.1', resolve));
    log(`workspace listening on 127.0.0.1:${constants.WORKSPACE_PORT}`);

    await runtime.apply();

    setInterval(cleanup, 60 * 60 * 1000).unref();
}

start().catch(function (error) {
    log('fatal:', error);
    process.exit(1);
});
