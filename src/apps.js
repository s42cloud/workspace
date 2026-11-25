import BoxError from './boxerror.js';
import catalog from './catalog.js';
import crypto from 'node:crypto';
import dashboard from './dashboard.js';
import database from './database.js';
import oidcClients from './oidcclients.js';
import settings from './settings.js';
import users from './users.js';

// The installed apps in the shape the ported box code expects: { id, fqdn, subdomain, label, manifest, ... }.
// The catalog says which apps exist, the apps table whether the admin enabled them and their SCIM token.

function toApp(entry, row, domain) {
    return {
        id: entry.id,
        label: entry.title,
        title: entry.title,
        subdomain: entry.subdomain,
        port: entry.port,
        enabled: !!row?.enabled,
        fqdn: domain ? `${entry.subdomain}.${domain}` : '',
        origin: domain ? `https://${entry.subdomain}.${domain}` : '',
        iconUrl: `/api/apps/${entry.id}/icon`,
        envHint: entry.envHint || '',
        aliasDomains: [],
        secondaryDomains: [],
        accessRestriction: null, // every user may use every app for now
        manifest: {
            id: entry.manifestId,
            addons: { oidc: { loginRedirectUri: entry.loginRedirectUri, publicClientLoginRedirectUri: entry.publicClientLoginRedirectUri } },
        },
    };
}

// makes sure every catalog app has a row. new apps start enabled
async function ensureRows() {
    for (const entry of catalog.list()) {
        await database.run('INSERT IGNORE INTO apps (id, enabled, scimToken) VALUES (?, 1, ?)', entry.id, crypto.randomBytes(32).toString('hex'));
    }
}

async function rows() {
    await ensureRows();
    return new Map((await database.all('SELECT * FROM apps')).map(row => [ row.id, row ]));
}

async function list() {
    const domain = await dashboard.getDomain();
    const appRows = await rows();
    return catalog.list().map(entry => toApp(entry, appRows.get(entry.id), domain));
}

async function get(id) {
    const entry = catalog.get(id);
    if (!entry) return null;
    return toApp(entry, (await rows()).get(id), await dashboard.getDomain());
}

async function getByFqdn(fqdn) {
    return (await list()).find(app => app.fqdn === fqdn) || null;
}

async function setEnabled(id, enabled) {
    await ensureRows();
    await database.run('UPDATE apps SET enabled = ? WHERE id = ?', enabled ? 1 : 0, id);
}

function canAccess(app, user) {
    if (!user || !user.active) return false;
    return app.accessRestriction === null || (app.accessRestriction.users || []).includes(user.id)
        || (app.accessRestriction.groups || []).some(groupId => (user.groupIds || []).includes(groupId));
}

function isOperator(app, user) {
    return users.isAdmin(user);
}

// env vars an admin set for an app, { NAME: value }. stored as a setting, the platform env wins over them
const ENV_NAME_FORMAT = /^[A-Za-z_][A-Za-z0-9_]*$/;

async function getEnv(id) {
    return await settings.getJson(`app_env_${id}`) || {};
}

async function setEnv(id, env) {
    if (typeof env !== 'object' || env === null || Array.isArray(env)) throw new BoxError(BoxError.BAD_FIELD, 'env must be an object');
    for (const [ name, value ] of Object.entries(env)) {
        if (!ENV_NAME_FORMAT.test(name)) throw new BoxError(BoxError.BAD_FIELD, `invalid env name ${name}`);
        if (name.startsWith('CLOUDRON') || [ 'PORT', 'APP_DATA_DIR', 'NODE_ENV', 'PATH', 'HOME' ].includes(name)) throw new BoxError(BoxError.BAD_FIELD, `${name} is set by the workspace`);
        if (typeof value !== 'string') throw new BoxError(BoxError.BAD_FIELD, `value of ${name} must be a string`);
    }
    await settings.setJson(`app_env_${id}`, env);
}

async function getScimToken(id) {
    return (await rows()).get(id)?.scimToken || '';
}

async function getIdByScimToken(token) {
    for (const [ id, row ] of await rows()) {
        const a = Buffer.from(row.scimToken), b = Buffer.from(token);
        if (a.length === b.length && crypto.timingSafeEqual(a, b)) return id;
    }
    return null;
}

// the OpenID clients of the apps, with redirect uris on the current domain
async function syncOidcClients() {
    for (const app of await list()) {
        const { loginRedirectUri, publicClientLoginRedirectUri } = app.manifest.addons.oidc;
        await oidcClients.upsert({ id: `${app.id}-oidc`, name: app.label, appId: app.id, loginRedirectUri, allowTokenExchange: true });
        if (publicClientLoginRedirectUri) {
            await oidcClients.upsert({ id: `${app.id}-oidc-public`, name: `${app.label} (public client)`, appId: app.id, loginRedirectUri: publicClientLoginRedirectUri, tokenEndpointAuthMethod: 'none' });
        }
    }
}

export default {
    list,
    get,
    getByFqdn,
    setEnabled,
    canAccess,
    isOperator,
    getScimToken,
    getEnv,
    setEnv,
    getIdByScimToken,
    syncOidcClients,
};
