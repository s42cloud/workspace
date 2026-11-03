import path from 'node:path';
import { fileURLToPath } from 'node:url';

import * as tegel from '@cloudron/tegel';
import { HttpError } from '@cloudron/tegel';

import { listApps, getAppIcon, getApplinkIcon } from './apps.js';
import * as cloudron from './cloudron.js';
import * as profile from './profile.js';
import * as setup from './setup.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isTestMode = process.env.NODE_ENV === 'test';

const oidcConfig = process.env.CLOUDRON ? {} : {
    issuer: process.env.OIDC_ISSUER_ORIGIN,
    clientId: process.env.OIDC_CLIENT_ID,
    clientSecret: process.env.OIDC_CLIENT_SECRET
};

const { app, router } = await tegel.createExpressApp(
    isTestMode
        ? { testMode: { username: 'testuser@test.com', email: 'testuser@test.com', name: 'Test User' } }
        : { oidcConfig }
);

const requireAuth = tegel.requireAuth();

function sendApiError(error, next, fallback) {
    if (!error.status || error.status >= 500) console.error(fallback + ':', error);
    next(new HttpError(error.status || 502, error.message || fallback));
}

function dataUrl(image) {
    if (typeof image !== 'string') return null;
    const match = image.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (!match) return null;
    return { contentType: match[1], buffer: Buffer.from(match[2], 'base64') };
}

function nonEmptyString(value) {
    return typeof value === 'string' && !!value.trim();
}

router.get('/api/setup', async (_req, res, next) => {
    try {
        res.json(await setup.getStatus());
    } catch (error) {
        sendApiError(error, next, 'Failed to read setup status');
    }
});

router.post('/api/setup', async (req, res, next) => {
    const { username, password, email, displayName, apps } = req.body || {};

    if (typeof username !== 'string' || typeof password !== 'string' || typeof email !== 'string') {
        return next(new HttpError(400, 'username, password and email are required'));
    }
    if (displayName !== undefined && typeof displayName !== 'string') return next(new HttpError(400, 'displayName must be a string'));
    if (!Array.isArray(apps)) return next(new HttpError(400, 'apps must be an array'));

    try {
        const result = await setup.submit({ username, password, email, displayName: displayName || '', apps });
        res.status(201).json({ token: result?.token || '' });
    } catch (error) {
        sendApiError(error, next, 'Failed to set up the workspace');
    }
});

router.get('/api/config', (_req, res) => {
    res.json({
        oidcProviderName: process.env.CLOUDRON_OIDC_PROVIDER_NAME || 'OpenID',
        dashboardUrl: cloudron.dashboardUrl()
    });
});

router.get('/api/healthcheck', (_req, res) => {
    res.json({ status: 'ok' });
});

router.get('/api/me', requireAuth, async (req, res) => {
    const user = req.user || {};

    if (cloudron.isConfigured() && user.accessToken) {
        try {
            const fresh = await profile.getProfile(user);
            return res.json({
                user: {
                    id: fresh.id || '',
                    username: fresh.username || '',
                    displayName: fresh.displayName || '',
                    name: fresh.displayName || '',
                    email: fresh.email || '',
                    fallbackEmail: fresh.fallbackEmail || '',
                    role: fresh.role || '',
                    source: fresh.source || '',
                    isLdapUser: !!fresh.isLdapUser,
                    totpEnabled: !!fresh.totpEnabled,
                    hasPasskey: !!fresh.hasPasskey,
                    picture: fresh.hasAvatar ? `/api/me/avatar?ts=${Date.now()}` : ''
                }
            });
        } catch (error) {
            console.error('Failed to fetch profile:', error);
        }
    }

    res.json({
        user: {
            id: '',
            username: user.username || user.sub || '',
            displayName: user.name || user.displayName || '',
            name: user.name || user.displayName || '',
            email: user.email || '',
            fallbackEmail: '',
            role: user.role || '',
            source: '',
            isLdapUser: false,
            totpEnabled: false,
            hasPasskey: false,
            picture: user.picture || ''
        }
    });
});

router.get('/api/me/avatar', requireAuth, async (req, res, next) => {
    try {
        const fresh = await profile.getProfile(req.user);
        if (!fresh.hasAvatar || !fresh.id) return res.status(404).end();

        const image = await profile.getAvatar(req.user, fresh.id);
        res.set('Cache-Control', 'no-cache');
        res.set('Content-Type', image.contentType);
        res.status(200).send(image.buffer);
    } catch (error) {
        sendApiError(error, next, 'Failed to get avatar');
    }
});

router.post('/api/me/displayName', requireAuth, async (req, res, next) => {
    if (!nonEmptyString(req.body?.displayName)) {
        return next(new HttpError(400, 'displayName must be a non-empty string'));
    }

    try {
        await profile.setDisplayName(req.user, req.body.displayName.trim());
        res.status(204).end();
    } catch (error) {
        sendApiError(error, next, 'Failed to set display name');
    }
});

router.post('/api/me/email', requireAuth, async (req, res, next) => {
    if (!nonEmptyString(req.body?.email)) return next(new HttpError(400, 'email must be a non-empty string'));
    if (!nonEmptyString(req.body?.password)) return next(new HttpError(400, 'password is required to change email'));

    try {
        await profile.setEmail(req.user, req.body.email.trim(), req.body.password);
        res.status(204).end();
    } catch (error) {
        sendApiError(error, next, 'Failed to set email');
    }
});

router.post('/api/me/fallbackEmail', requireAuth, async (req, res, next) => {
    if (typeof req.body?.fallbackEmail !== 'string') return next(new HttpError(400, 'fallbackEmail must be a string'));
    if (!nonEmptyString(req.body?.password)) return next(new HttpError(400, 'password is required to change the recovery email'));

    try {
        await profile.setFallbackEmail(req.user, req.body.fallbackEmail.trim(), req.body.password);
        res.status(204).end();
    } catch (error) {
        sendApiError(error, next, 'Failed to set recovery email');
    }
});

router.post('/api/me/password', requireAuth, async (req, res, next) => {
    if (!nonEmptyString(req.body?.password)) return next(new HttpError(400, 'password must be a non-empty string'));
    if (!nonEmptyString(req.body?.newPassword)) return next(new HttpError(400, 'newPassword must be a non-empty string'));

    try {
        await profile.setPassword(req.user, req.body.password, req.body.newPassword);
        res.status(204).end();
    } catch (error) {
        sendApiError(error, next, 'Failed to set password');
    }
});

router.post('/api/me/avatar', requireAuth, async (req, res, next) => {
    const image = dataUrl(req.body?.image);
    if (!image) return next(new HttpError(400, 'image must be a base64 data URL'));

    try {
        await profile.setAvatar(req.user, image.buffer, image.contentType);
        res.status(204).end();
    } catch (error) {
        sendApiError(error, next, 'Failed to set avatar');
    }
});

router.delete('/api/me/avatar', requireAuth, async (req, res, next) => {
    try {
        await profile.unsetAvatar(req.user);
        res.status(204).end();
    } catch (error) {
        sendApiError(error, next, 'Failed to unset avatar');
    }
});

router.get('/api/me/sessions', requireAuth, async (req, res, next) => {
    try {
        res.json(await profile.getSessions(req.user));
    } catch (error) {
        sendApiError(error, next, 'Failed to list sessions');
    }
});

router.delete('/api/me/sessions/:id', requireAuth, async (req, res, next) => {
    try {
        await profile.removeSession(req.user, req.params.id);
        res.status(204).end();
    } catch (error) {
        sendApiError(error, next, 'Failed to remove session');
    }
});

router.delete('/api/me/sessions', requireAuth, async (req, res, next) => {
    try {
        await profile.removeAllSessions(req.user);
        res.status(204).end();
    } catch (error) {
        sendApiError(error, next, 'Failed to remove sessions');
    }
});

router.post('/api/me/totp/secret', requireAuth, async (req, res, next) => {
    try {
        res.json(await profile.setTotpSecret(req.user));
    } catch (error) {
        sendApiError(error, next, 'Failed to set up TOTP');
    }
});

router.post('/api/me/totp/enable', requireAuth, async (req, res, next) => {
    if (!nonEmptyString(req.body?.totpToken)) return next(new HttpError(400, 'totpToken must be a non-empty string'));

    try {
        res.json(await profile.enableTotp(req.user, req.body.totpToken.trim()));
    } catch (error) {
        sendApiError(error, next, 'Failed to enable TOTP');
    }
});

router.post('/api/me/totp/disable', requireAuth, async (req, res, next) => {
    if (!nonEmptyString(req.body?.password)) return next(new HttpError(400, 'password must be a non-empty string'));

    try {
        await profile.disableTotp(req.user, req.body.password);
        res.status(204).end();
    } catch (error) {
        sendApiError(error, next, 'Failed to disable TOTP');
    }
});

router.post('/api/me/passkey/disable', requireAuth, async (req, res, next) => {
    if (!nonEmptyString(req.body?.password)) return next(new HttpError(400, 'password must be a non-empty string'));

    try {
        await profile.disablePasskey(req.user, req.body.password);
        res.status(204).end();
    } catch (error) {
        sendApiError(error, next, 'Failed to disable passkey');
    }
});

router.get('/api/me/appPasswords', requireAuth, async (req, res, next) => {
    try {
        res.json(await profile.listAppPasswords(req.user));
    } catch (error) {
        sendApiError(error, next, 'Failed to list app passwords');
    }
});

router.post('/api/me/appPasswords', requireAuth, async (req, res, next) => {
    const { identifiers, name, expirationTime } = req.body || {};

    if (!nonEmptyString(name)) return next(new HttpError(400, 'name must be a non-empty string'));
    if (!Array.isArray(identifiers) || identifiers.some(identifier => typeof identifier !== 'string')) {
        return next(new HttpError(400, 'identifiers must be an array of strings'));
    }
    if (expirationTime !== null && expirationTime !== undefined && typeof expirationTime !== 'string') {
        return next(new HttpError(400, 'expirationTime must be a string or null'));
    }

    try {
        res.status(201).json(await profile.addAppPassword(req.user, {
            identifiers,
            name: name.trim(),
            expirationTime: expirationTime || null
        }));
    } catch (error) {
        sendApiError(error, next, 'Failed to add app password');
    }
});

router.delete('/api/me/appPasswords/:id', requireAuth, async (req, res, next) => {
    try {
        await profile.removeAppPassword(req.user, req.params.id);
        res.status(204).end();
    } catch (error) {
        sendApiError(error, next, 'Failed to remove app password');
    }
});

router.get('/api/apps', requireAuth, async (req, res, next) => {
    try {
        const apps = await listApps(req.user);
        res.json({ apps });
    } catch (error) {
        sendApiError(error, next, 'Failed to list apps');
    }
});

router.get('/api/apps/:id/icon', requireAuth, async (req, res, next) => {
    try {
        const image = await getAppIcon(req.user, req.params.id);
        res.set('Cache-Control', 'private, max-age=300');
        res.set('Content-Type', image.contentType);
        res.status(200).send(image.buffer);
    } catch (error) {
        if (error.status === 404) return res.status(404).end();
        sendApiError(error, next, 'Failed to get app icon');
    }
});

router.get('/api/applinks/:id/icon', requireAuth, async (req, res, next) => {
    try {
        const image = await getApplinkIcon(req.user, req.params.id);
        res.set('Cache-Control', 'private, max-age=300');
        res.set('Content-Type', image.contentType);
        res.status(200).send(image.buffer);
    } catch (error) {
        if (error.status === 404) return res.status(404).end();
        sendApiError(error, next, 'Failed to get link icon');
    }
});

router.all('/api/v1/*path', requireAuth, async (req, res, next) => {
    try {
        await cloudron.proxy(req, res);
    } catch (error) {
        if (res.headersSent) return res.destroy();
        sendApiError(error, next, 'Failed to reach the Cloudron API');
    }
});

router.get('/auth/login', tegel.oidcRedirectToLoginProvider);
router.get('/auth/logout', tegel.logout('/'));
router.get('/auth/callback', tegel.oidcCallback('/', '/?error=auth_failed'));

app.use(tegel.servePath(path.join(__dirname, '..', 'frontend', 'dist')));

app.get('/*path', (req, res) => {
    if (req.path.indexOf('/api/') === 0 || req.path.indexOf('/auth/') === 0) {
        return res.status(404).json({ error: 'Not found' });
    }
    res.sendFile(path.join(__dirname, '..', 'frontend', 'dist', 'index.html'));
});

async function start() {
    const host = '0.0.0.0';
    const port = 3000;

    app.listen(port, host, (error) => {
        if (error) return console.error(`Failed to start server on port ${port}.`, error);
        console.log(`Hub running at http://${host}:${port}`);
    });
}

if (!isTestMode) {
    start().catch(console.error);
}

export { app };
