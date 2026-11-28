import apps from '../apps.js';
import AuditSource from '../auditsource.js';
import express from 'express';
import dashboard from '../dashboard.js';
import groups from '../groups.js';
import mail from '../mail.js';
import profile from './profile.js';
import runtime from '../runtime.js';
import supervisor from '../supervisorclient.js';
import users from '../users.js';
import workspace from '../workspace.js';
import { HttpError } from '@cloudron/connect-lastmile';

const { handler } = profile;

// /api/admin: users, groups, apps and workspace settings. Only for admins (requireAdmin in server.js)

async function loadUser(req, res, next) {
    const user = await users.get(req.params.id);
    if (!user) return next(new HttpError(404, 'User not found'));
    req.targetUser = user;
    next();
}

async function loadGroup(req, res, next) {
    const group = await groups.get(req.params.id);
    if (!group) return next(new HttpError(404, 'Group not found'));
    req.targetGroup = group;
    next();
}

// an admin may not change owners, nor take away the last owner
function canManage(actor, target) {
    return users.compareRoles(actor.role, target.role) >= 0;
}

async function appStatus() {
    const processes = supervisor.isAvailable() ? await supervisor.getStatus() : [];
    return (await apps.list()).map(function (app) {
        const process = processes.find(p => p.name === `app-${app.id}`);
        return { id: app.id, label: app.label, subdomain: app.subdomain, fqdn: app.fqdn, origin: app.origin, enabled: app.enabled, iconUrl: app.iconUrl, envHint: app.envHint, process: process || null };
    });
}

function create() {
    const router = express.Router();

    router.get('/users', handler(async function (req, res) {
        res.json({ users: (await users.list()).map(users.removePrivateFields) });
    }));

    router.post('/users', handler(async function (req, res) {
        const { email, username, password, displayName, role } = req.body || {};
        if (typeof email !== 'string' || typeof username !== 'string' || typeof password !== 'string') throw new HttpError(400, 'email, username and password are required');
        if (role && users.compareRoles(req.user.role, role) < 0) throw new HttpError(403, 'Cannot create a user with a higher role');

        const id = await users.add(email, { username, password, displayName: displayName || '', role: role || users.ROLE_USER }, AuditSource.fromRequest(req));
        mail.scheduleSync();
        res.status(201).json(users.removePrivateFields(await users.get(id)));
    }));

    router.get('/users/:id', loadUser, handler(async function (req, res) {
        res.json(users.removePrivateFields(req.targetUser));
    }));

    router.post('/users/:id', loadUser, handler(async function (req, res) {
        if (!canManage(req.user, req.targetUser)) throw new HttpError(403, 'Cannot change a user with a higher role');

        const data = {};
        for (const field of [ 'email', 'fallbackEmail', 'displayName', 'username', 'role', 'active' ]) {
            if (field in (req.body || {})) data[field] = req.body[field];
        }
        if ('active' in data && typeof data.active !== 'boolean') throw new HttpError(400, 'active must be a boolean');
        if ('role' in data && users.compareRoles(req.user.role, data.role) < 0) throw new HttpError(403, 'Cannot grant a higher role');
        if (req.targetUser.id === req.user.id && ('role' in data || data.active === false)) throw new HttpError(409, 'Cannot change your own role or disable yourself');

        await users.update(req.targetUser, data, AuditSource.fromRequest(req));
        if ('username' in data) mail.scheduleSync();
        res.json(users.removePrivateFields(await users.get(req.targetUser.id)));
    }));

    router.post('/users/:id/password', loadUser, handler(async function (req, res) {
        if (!canManage(req.user, req.targetUser)) throw new HttpError(403, 'Cannot change a user with a higher role');
        if (typeof req.body?.password !== 'string') throw new HttpError(400, 'password must be a string');
        await users.setPassword(req.targetUser, req.body.password, {}, AuditSource.fromRequest(req));
        res.status(204).end();
    }));

    router.post('/users/:id/totp_disable', loadUser, handler(async function (req, res) {
        if (!canManage(req.user, req.targetUser)) throw new HttpError(403, 'Cannot change a user with a higher role');
        await users.disableTotp(req.targetUser, AuditSource.fromRequest(req));
        res.status(204).end();
    }));

    router.post('/users/:id/groups', loadUser, handler(async function (req, res) {
        if (!Array.isArray(req.body?.groupIds)) throw new HttpError(400, 'groupIds must be an array');
        await groups.setMembership(req.targetUser, req.body.groupIds, AuditSource.fromRequest(req));
        res.status(204).end();
    }));

    router.get('/users/:id/avatar', loadUser, handler(async function (req, res) {
        const avatar = await users.getAvatar(req.targetUser);
        if (!avatar) return res.status(404).end();
        res.type(avatar.contentType).send(avatar.buffer);
    }));

    router.delete('/users/:id', loadUser, handler(async function (req, res) {
        if (req.targetUser.id === req.user.id) throw new HttpError(409, 'Cannot remove yourself');
        if (!canManage(req.user, req.targetUser)) throw new HttpError(403, 'Cannot remove a user with a higher role');
        await users.del(req.targetUser, AuditSource.fromRequest(req));
        mail.scheduleSync();
        res.status(204).end();
    }));

    router.get('/groups', handler(async function (req, res) {
        res.json({ groups: await groups.listWithMembers() });
    }));

    router.post('/groups', handler(async function (req, res) {
        if (typeof req.body?.name !== 'string') throw new HttpError(400, 'name must be a string');
        res.status(201).json(await groups.add({ name: req.body.name }, AuditSource.fromRequest(req)));
    }));

    router.post('/groups/:id', loadGroup, handler(async function (req, res) {
        if (typeof req.body?.name === 'string') await groups.update(req.targetGroup, { name: req.body.name }, AuditSource.fromRequest(req));
        if (Array.isArray(req.body?.userIds)) await groups.setMembers(req.targetGroup, req.body.userIds, AuditSource.fromRequest(req));
        res.json(await groups.get(req.targetGroup.id));
    }));

    router.delete('/groups/:id', loadGroup, handler(async function (req, res) {
        await groups.del(req.targetGroup, AuditSource.fromRequest(req));
        res.status(204).end();
    }));

    router.get('/apps', handler(async function (req, res) {
        res.json({ apps: await appStatus() });
    }));

    router.post('/apps/:id', handler(async function (req, res) {
        const app = await apps.get(req.params.id);
        if (!app) throw new HttpError(404, 'App not found');
        if (typeof req.body?.enabled !== 'boolean') throw new HttpError(400, 'enabled must be a boolean');

        await apps.setEnabled(app.id, req.body.enabled);
        await runtime.apply();
        res.status(204).end();
    }));

    router.get('/apps/:id/env', handler(async function (req, res) {
        if (!await apps.get(req.params.id)) throw new HttpError(404, 'App not found');
        res.json({ env: await apps.getEnv(req.params.id) });
    }));

    // replaces the env vars of the app and restarts it
    router.post('/apps/:id/env', handler(async function (req, res) {
        if (!await apps.get(req.params.id)) throw new HttpError(404, 'App not found');
        await apps.setEnv(req.params.id, req.body?.env);
        await runtime.apply();
        res.status(204).end();
    }));

    router.post('/apps/:id/restart', handler(async function (req, res) {
        if (!await apps.get(req.params.id)) throw new HttpError(404, 'App not found');
        if (!supervisor.isAvailable()) throw new HttpError(409, 'No supervisor in development mode');
        await supervisor.restartProcess(`app-${req.params.id}`);
        res.status(204).end();
    }));

    // name is an app id, 'workspace' or 'caddy'
    router.get('/logs/:name', handler(async function (req, res) {
        const name = req.params.name;
        const appIds = (await apps.list()).map(app => app.id);
        if (![ 'workspace', 'caddy', ...appIds ].includes(name)) throw new HttpError(404, 'No such log');
        if (!supervisor.isAvailable()) return res.json({ lines: '' });

        const lines = Math.min(Number(req.query.lines) || 300, 5000);
        res.json({ lines: await supervisor.getLogs(appIds.includes(name) ? `app-${name}` : name, lines) });
    }));

    router.get('/settings', handler(async function (req, res) {
        res.json({ ...await workspace.getConfig(), certificates: await workspace.getCertificates() });
    }));

    router.post('/settings/name', handler(async function (req, res) {
        await workspace.setName(req.body?.name);
        res.status(204).end();
    }));

    router.post('/settings/acme_email', handler(async function (req, res) {
        await workspace.setAcmeEmail(req.body?.email ?? '');
        res.status(204).end();
    }));

    router.post('/settings/dns_check', handler(async function (req, res) {
        if (typeof req.body?.domain !== 'string') throw new HttpError(400, 'domain must be a string');
        const { fqdn } = await dashboard.getLocation();
        // behind hub.<domain> the browser used a name, not the server ip
        res.json(await workspace.checkDns(req.body.domain.trim().toLowerCase(), req.hostname === fqdn ? null : req.hostname));
    }));

    router.post('/settings/domain', handler(async function (req, res) {
        if (typeof req.body?.domain !== 'string') throw new HttpError(400, 'domain must be a string');
        const token = await workspace.setDomain(req.body.domain, req.user);
        const { workspaceOrigin } = await workspace.getConfig();
        res.json({ workspaceOrigin, loginUrl: `${workspaceOrigin}/auth/first-login#${encodeURIComponent(token)}` });
    }));

    router.get('/mail/dns_records', handler(async function (req, res) {
        const domain = await dashboard.getDomain();
        res.json({ domain, records: domain ? await mail.getDnsRecords(domain, { check: req.query.check === 'true' }) : [] });
    }));

    router.get('/certificates', handler(async function (req, res) {
        res.json({ certificates: await workspace.getCertificates() });
    }));

    return router;
}

export default {
    create,
};
