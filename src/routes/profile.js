import apps from '../apps.js';
import appTokens from '../apptokens.js';
import AuditSource from '../auditsource.js';
import BoxError from '../boxerror.js';
import express from 'express';
import { grants } from '../oidc/records.js';
import oidcClients from '../oidcclients.js';
import passkeys from '../passkeys.js';
import safe from '@cloudron/safetydance';
import store from '../oidc/store.js';
import users from '../users.js';
import { HttpError } from '@cloudron/connect-lastmile';

// /api/me: the profile of the signed-in user (req.user)

function nonEmptyString(value) {
    return typeof value === 'string' && !!value.trim();
}

function dataUrl(image) {
    if (typeof image !== 'string') return null;
    const match = image.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (!match) return null;
    return { contentType: match[1], buffer: Buffer.from(match[2], 'base64') };
}

function toHttpError(error) {
    if (error instanceof HttpError) return error;
    if (!(error instanceof BoxError)) return new HttpError(500, error);

    switch (error.reason) {
    case BoxError.BAD_FIELD: return new HttpError(400, error.message);
    case BoxError.NOT_FOUND: return new HttpError(404, error.message);
    case BoxError.ALREADY_EXISTS:
    case BoxError.BAD_STATE:
    case BoxError.CONFLICT: return new HttpError(409, error.message);
    case BoxError.INVALID_CREDENTIALS: return new HttpError(412, error.message);
    case BoxError.EXTERNAL_ERROR: return new HttpError(424, error.message);
    default: return new HttpError(500, error.message);
    }
}

// wraps an async handler, so that thrown errors end up in lastMile
function handler(fn) {
    return async function (req, res, next) {
        const [error] = await safe(fn(req, res, next));
        if (error) next(toHttpError(error));
    };
}

async function verifyPassword(user, password) {
    if (!nonEmptyString(password)) throw new HttpError(400, 'password is required');
    const [error] = await safe(users.verify(user, password, users.SOURCE_WEBADMIN, { skipTotpCheck: true }));
    if (error) throw new HttpError(412, 'Wrong password');
}

function profileOf(user, hasPasskey) {
    return {
        id: user.id,
        username: user.username,
        displayName: user.displayName,
        name: user.displayName,
        email: user.email,
        fallbackEmail: user.fallbackEmail,
        role: user.role,
        source: '',
        isLdapUser: false,
        totpEnabled: user.totpEnabled,
        hasPasskey,
        picture: user.hasAvatar ? `/api/me/avatar?ts=${Date.now()}` : '',
    };
}

// the OpenID grants of the user are its sessions: one per app it signed into
async function listSessions(user) {
    const appList = await apps.list();
    const result = [];

    for (const record of await store.list(store.KINDS.GRANT)) {
        const grant = record.payload;
        if (!grant || grant.accountId !== user.username || grant.exp * 1000 < Date.now()) continue;

        const client = await oidcClients.get(grant.clientId);
        const app = client?.appId ? appList.find(a => a.id === client.appId) : null;

        result.push({
            id: grant.jti,
            name: app ? app.label : (client?.name || grant.clientId),
            creationTime: new Date(grant.iat * 1000).toISOString(),
            expirationTime: new Date(grant.exp * 1000).toISOString(),
            clientId: grant.clientId,
            lastUsedTime: null,
            current: false, // the workspace session itself is not a grant row the user can end here, /auth/logout does that
        });
    }

    return result.sort((a, b) => b.creationTime.localeCompare(a.creationTime));
}

function create() {
    const router = express.Router();

    router.get('/', handler(async function (req, res) {
        const userPasskeys = await passkeys.listByUserId(req.user.id);
        res.json({ user: profileOf(req.user, userPasskeys.length > 0) });
    }));

    router.get('/avatar', handler(async function (req, res) {
        const avatar = await users.getAvatar(req.user);
        if (!avatar) return res.status(404).end();
        res.set('Cache-Control', 'no-cache').type(avatar.contentType).send(avatar.buffer);
    }));

    router.post('/avatar', handler(async function (req, res) {
        const image = dataUrl(req.body?.image);
        if (!image) throw new HttpError(400, 'image must be a base64 data URL');
        if (image.buffer.length > 5 * 1024 * 1024) throw new HttpError(413, 'image is too large');
        await users.setAvatar(req.user, image.buffer, image.contentType);
        res.status(204).end();
    }));

    router.delete('/avatar', handler(async function (req, res) {
        await users.setAvatar(req.user, null);
        res.status(204).end();
    }));

    router.post('/displayName', handler(async function (req, res) {
        if (!nonEmptyString(req.body?.displayName)) throw new HttpError(400, 'displayName must be a non-empty string');
        await users.update(req.user, { displayName: req.body.displayName.trim() }, AuditSource.fromRequest(req));
        res.status(204).end();
    }));

    router.post('/email', handler(async function (req, res) {
        if (!nonEmptyString(req.body?.email)) throw new HttpError(400, 'email must be a non-empty string');
        await verifyPassword(req.user, req.body.password);
        await users.update(req.user, { email: req.body.email.trim() }, AuditSource.fromRequest(req));
        res.status(204).end();
    }));

    router.post('/fallbackEmail', handler(async function (req, res) {
        if (typeof req.body?.fallbackEmail !== 'string') throw new HttpError(400, 'fallbackEmail must be a string');
        await verifyPassword(req.user, req.body.password);
        await users.update(req.user, { fallbackEmail: req.body.fallbackEmail.trim() }, AuditSource.fromRequest(req));
        res.status(204).end();
    }));

    router.post('/password', handler(async function (req, res) {
        if (!nonEmptyString(req.body?.newPassword)) throw new HttpError(400, 'newPassword must be a non-empty string');
        await verifyPassword(req.user, req.body.password);
        await users.setPassword(req.user, req.body.newPassword, {}, AuditSource.fromRequest(req));
        res.status(204).end();
    }));

    router.get('/sessions', handler(async function (req, res) {
        res.json({ sessions: await listSessions(req.user) });
    }));

    router.delete('/sessions/current', handler(async function (req, res) {
        req.session.destroy(() => res.status(204).end());
    }));

    router.delete('/sessions/:id', handler(async function (req, res) {
        const sessions = await listSessions(req.user);
        if (!sessions.some(s => s.id === req.params.id)) throw new HttpError(404, 'Session not found');
        await grants.revoke(req.params.id);
        res.status(204).end();
    }));

    router.delete('/sessions', handler(async function (req, res) {
        for (const session of await listSessions(req.user)) {
            if (!session.current) await grants.revoke(session.id);
        }
        res.status(204).end();
    }));

    router.post('/totp/secret', handler(async function (req, res) {
        res.json(await users.setTotpSecret(req.user, AuditSource.fromRequest(req)));
    }));

    router.post('/totp/enable', handler(async function (req, res) {
        if (!nonEmptyString(req.body?.totpToken)) throw new HttpError(400, 'totpToken must be a non-empty string');
        res.json(await users.enableTotp(req.user, req.body.totpToken.trim(), AuditSource.fromRequest(req)));
    }));

    router.post('/totp/disable', handler(async function (req, res) {
        await verifyPassword(req.user, req.body?.password);
        await users.disableTotp(req.user, AuditSource.fromRequest(req));
        res.status(204).end();
    }));

    // passkeys are bound to hub.<domain>, so they only work once a domain is set
    router.post('/passkey/registration_options', handler(async function (req, res) {
        res.json(await passkeys.getRegistrationOptions(req.user));
    }));

    router.post('/passkey/register', handler(async function (req, res) {
        if (!req.body?.response || typeof req.body.response !== 'object') throw new HttpError(400, 'response must be an object');
        const name = typeof req.body.name === 'string' && req.body.name.trim() ? req.body.name.trim().slice(0, 64) : 'Passkey';
        res.status(201).json(await passkeys.verifyRegistration(req.user, req.body.response, name));
    }));

    router.post('/passkey/disable', handler(async function (req, res) {
        await verifyPassword(req.user, req.body?.password);
        for (const passkey of await passkeys.listByUserId(req.user.id)) await passkeys.del(passkey.id);
        res.status(204).end();
    }));

    router.get('/appPasswords', handler(async function (req, res) {
        const list = await appTokens.list(req.user.id);
        res.json({ appTokens: list.map(appTokens.removePrivateFields) });
    }));

    router.post('/appPasswords', handler(async function (req, res) {
        const { identifiers, name, expirationTime } = req.body || {};
        if (!nonEmptyString(name)) throw new HttpError(400, 'name must be a non-empty string');
        if (expirationTime !== null && expirationTime !== undefined && typeof expirationTime !== 'string') throw new HttpError(400, 'expirationTime must be a string or null');

        const known = new Set((await apps.list()).map(app => app.id));
        if (!Array.isArray(identifiers) || identifiers.some(id => !known.has(id))) throw new HttpError(400, 'identifiers must be app ids');

        res.status(201).json(await appTokens.add(req.user.id, identifiers, name.trim(), expirationTime || null));
    }));

    router.delete('/appPasswords/:id', handler(async function (req, res) {
        const appPassword = await appTokens.get(req.params.id);
        if (!appPassword || appPassword.targetUserId !== req.user.id) throw new HttpError(404, 'App password not found');
        await appTokens.del(appPassword.id);
        res.status(204).end();
    }));

    return router;
}

export default {
    create,
    handler,
    toHttpError,
};
