import appbridge from './appbridge.js';
import apps from './apps.js';
import branding from './branding.js';
import catalog from './catalog.js';
import constants from './constants.js';
import dashboard from './dashboard.js';
import logger from './logger.js';
import mail from './mail.js';
import oidcClients from './oidcclients.js';
import path from 'node:path';
import paths from './paths.js';
import settings from './settings.js';
import supervisor from './supervisorclient.js';

const { log } = logger('runtime');

// Turns the workspace state (domain, enabled apps, OpenID clients, SCIM tokens) into the config of the supervisor and
// sends it. Called at startup and whenever the domain or the enabled apps change.

// the env of an app: OpenID client, SCIM, app bridge and data directory
async function appEnv(app, domain) {
    const workspaceOrigin = `https://${constants.HUB_SUBDOMAIN}.${domain}`;
    const issuer = `${workspaceOrigin}/openid`;
    const client = await oidcClients.get(`${app.id}-oidc`);
    const dataDir = path.join(paths.APPS_DATA_DIR, app.id);

    const env = {
        CLOUDRON: '1',
        PORT: String(app.port),
        APP_DATA_DIR: dataDir,
        CLOUDRON_APP_ORIGIN: app.origin,
        CLOUDRON_APP_DOMAIN: app.fqdn,
        CLOUDRON_WEBADMIN_ORIGIN: workspaceOrigin,
        CLOUDRON_API_ORIGIN: workspaceOrigin,
        CLOUDRON_APP_BRIDGE_ORIGIN: await appbridge.originForApp(app.id),
        CLOUDRON_SCIM_ORIGIN: `http://127.0.0.1:${constants.SCIM_PORT}`,
        CLOUDRON_SCIM_TOKEN: await apps.getScimToken(app.id),
        CLOUDRON_OIDC_DISCOVERY_URL: `${issuer}/.well-known/openid-configuration`,
        CLOUDRON_OIDC_ISSUER: issuer,
        CLOUDRON_OIDC_AUTH_ENDPOINT: `${issuer}/auth`,
        CLOUDRON_OIDC_TOKEN_ENDPOINT: `${issuer}/token`,
        CLOUDRON_OIDC_KEYS_ENDPOINT: `${issuer}/jwks`,
        CLOUDRON_OIDC_PROFILE_ENDPOINT: `${issuer}/me`,
        CLOUDRON_OIDC_CLIENT_ID: client.id,
        CLOUDRON_OIDC_CLIENT_SECRET: client.secret,
        CLOUDRON_OIDC_PROVIDER_NAME: await branding.getWorkspaceName(),
    };

    // where the other apps are, as <APP ID>_ORIGIN (CALENDAR_ORIGIN, CUBBY_ORIGIN, ...). apps guess these from the
    // issuer otherwise, which assumes another workspace name (my.<domain>)
    for (const other of await apps.list()) {
        if (other.enabled && other.id !== app.id) env[`${other.id.toUpperCase()}_ORIGIN`] = other.origin;
    }

    const entry = catalog.get(app.id);
    if (entry.publicClientLoginRedirectUri) env.CLOUDRON_OIDC_PUBLIC_CLIENT_ID = `${app.id}-oidc-public`;
    if (entry.email) Object.assign(env, mail.emailEnv());

    return { ...await apps.getEnv(app.id), ...env, ...entry.env({ env, dataDir, domain }) };
}

async function buildConfig() {
    const domain = await dashboard.getDomain();
    const config = { domain, acmeEmail: await settings.get(settings.ACME_EMAIL_KEY) || '', mail: await mail.getTokens(), apps: [] };

    for (const app of await apps.list()) {
        const entry = catalog.get(app.id);
        config.apps.push({
            id: app.id,
            subdomain: app.subdomain,
            port: app.port,
            enabled: app.enabled,
            command: entry.command,
            dataDirs: entry.dataDirs || [],
            env: domain ? await appEnv(app, domain) : {},
        });
    }

    return config;
}

async function apply() {
    await apps.syncOidcClients();
    await oidcClients.ensureWorkspaceClient();
    await mail.setup(await dashboard.getDomain());

    if (!supervisor.isAvailable()) {
        log('apply: no supervisor, not starting apps (development mode)');
        return;
    }

    await supervisor.setConfig(await buildConfig());
    log('apply: sent config to the supervisor');
}

export default {
    apply,
    buildConfig,
};
