import path from 'node:path';
import { fileURLToPath } from 'node:url';

import * as tegel from '@cloudron/tegel';
import { HttpError } from '@cloudron/tegel';

import { listApps, getAppIcon, getApplinkIcon } from './apps.js';
import * as cloudron from './cloudron.js';
import * as profile from './profile.js';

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
                    name: fresh.displayName || '',
                    email: fresh.email || '',
                    role: fresh.role || '',
                    picture: fresh.hasAvatar ? `/api/me/avatar?ts=${Date.now()}` : '',
                    hasBackgroundImage: !!fresh.hasBackgroundImage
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
            name: user.name || user.displayName || '',
            email: user.email || '',
            role: user.role || '',
            picture: user.picture || '',
            hasBackgroundImage: false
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
    if (typeof req.body?.displayName !== 'string' || !req.body.displayName.trim()) {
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
    if (typeof req.body?.email !== 'string' || !req.body.email.trim()) return next(new HttpError(400, 'email must be a non-empty string'));
    if (typeof req.body?.password !== 'string' || !req.body.password) return next(new HttpError(400, 'password is required to change email'));

    try {
        await profile.setEmail(req.user, req.body.email.trim(), req.body.password);
        res.status(204).end();
    } catch (error) {
        sendApiError(error, next, 'Failed to set email');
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

router.get('/api/me/backgroundImage', requireAuth, async (req, res, next) => {
    try {
        const image = await profile.getBackgroundImage(req.user);
        if (!image) return res.status(404).end();

        res.set('Cache-Control', 'no-cache');
        res.set('Content-Type', image.contentType);
        res.status(200).send(image.buffer);
    } catch (error) {
        sendApiError(error, next, 'Failed to get background image');
    }
});

router.post('/api/me/backgroundImage', requireAuth, async (req, res, next) => {
    const image = dataUrl(req.body?.image);
    if (!image) return next(new HttpError(400, 'image must be a base64 data URL'));

    try {
        await profile.setBackgroundImage(req.user, image.buffer, image.contentType);
        res.status(204).end();
    } catch (error) {
        sendApiError(error, next, 'Failed to set background image');
    }
});

router.delete('/api/me/backgroundImage', requireAuth, async (req, res, next) => {
    try {
        await profile.unsetBackgroundImage(req.user);
        res.status(204).end();
    } catch (error) {
        sendApiError(error, next, 'Failed to unset background image');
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
