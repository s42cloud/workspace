import apps from './apps.js';
import BoxError from './boxerror.js';
import constants from './constants.js';
import crypto from 'node:crypto';
import dashboard from './dashboard.js';
import dns from 'node:dns/promises';
import workspaceauth from './workspaceauth.js';
import { issuer } from './oidc/provider.js';
import logger from './logger.js';
import loginTokens from './login-tokens.js';
import net from 'node:net';
import oidcClients from './oidcclients.js';
import passkeys from './passkeys.js';
import runtime from './runtime.js';
import settings from './settings.js';
import supervisor from './supervisorclient.js';
import users from './users.js';

const { log } = logger('workspace');

// Workspace wide settings: the domain, the name and the setup state.

const DOMAIN_FORMAT = /^(?=.{4,200}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const DEV = process.env.S42_DEV === '1';

function validateDomain(domain) {
    if (!DOMAIN_FORMAT.test(domain)) return new BoxError(BoxError.BAD_FIELD, 'Invalid domain');
    return null;
}

// 'admin' until the first user exists, 'domain' until a domain is set, then 'done'. local development has no caddy
// for the domain step, so S42_DEV ends the setup after the admin and the workspace stays on http://localhost:3000
async function getSetupStep() {
    if (!await users.isActivated()) return 'admin';
    if (!DEV && !await dashboard.getDomain()) return 'domain';
    return 'done';
}

// the A records of hub.<domain>, of every enabled app and of a random name below the domain, which only resolves with
// the wildcard record. An own record of a name overrides the wildcard, so each name has to point to the same server.
// The reference is the IP the browser used, else what the wildcard resolves to.
async function checkDns(domain, expectedIp) {
    const error = validateDomain(domain);
    if (error) throw error;

    async function resolve(name) {
        try {
            return await dns.resolve4(name);
        } catch (resolveError) {
            if (resolveError.code === 'ENOTFOUND' || resolveError.code === 'ENODATA') return [];
            throw new BoxError(BoxError.EXTERNAL_ERROR, `DNS lookup of ${name} failed: ${resolveError.code || resolveError.message}`);
        }
    }

    const wildcardName = `s42-check-${crypto.randomBytes(4).toString('hex')}.${domain}`;
    const wildcardIps = await resolve(wildcardName);
    const ip = net.isIPv4(expectedIp || '') ? expectedIp : null;
    const reference = ip ? [ ip ] : wildcardIps;

    function result(name, addresses) {
        return { name, addresses, ok: addresses.length > 0 && addresses.every(a => reference.includes(a)) };
    }

    const names = [ `${constants.HUB_SUBDOMAIN}.${domain}`, ...(await apps.list()).filter(app => app.enabled).map(app => `${app.subdomain}.${domain}`) ];
    const records = await Promise.all(names.map(async name => result(name, await resolve(name))));
    const wildcard = result(`*.${domain}`, wildcardIps);

    return {
        expectedIp: ip,
        wildcard,
        workspace: records[0],
        records,
        ok: wildcard.ok && records.every(r => r.ok),
    };
}

// returns a one-time login token for user, valid on the new domain
async function setDomain(domain, user) {
    domain = domain.trim().toLowerCase().replace(/\.$/, '');
    const error = validateDomain(domain);
    if (error) throw error;

    const previous = await dashboard.getDomain();
    if (previous !== domain) {
        log(`setDomain: ${previous || '(none)'} -> ${domain}`);
        await settings.set(settings.DOMAIN_KEY, domain);

        // passkeys are bound to the old domain
        if (previous) await passkeys.delAll();

        await issuer.load();
        workspaceauth.reset();
    }

    await runtime.apply();

    const { accessToken } = await loginTokens.add({ clientId: oidcClients.ID_WORKSPACE, userId: user.id, expirationTime: Date.now() + 24 * 60 * 60 * 1000 });
    return accessToken;
}

async function getCertificates() {
    if (!supervisor.isAvailable()) return [];
    return await supervisor.getCertificates();
}

async function getConfig() {
    const domain = await dashboard.getDomain();
    return {
        name: await settings.get(settings.WORKSPACE_NAME_KEY),
        domain,
        workspaceOrigin: await dashboard.getOrigin(),
        acmeEmail: await settings.get(settings.ACME_EMAIL_KEY) || '',
    };
}

async function setName(name) {
    if (typeof name !== 'string' || !name.trim() || name.length > 64) throw new BoxError(BoxError.BAD_FIELD, 'name must be 1 to 64 characters');
    await settings.set(settings.WORKSPACE_NAME_KEY, name.trim());
    await runtime.apply(); // apps show it as CLOUDRON_OIDC_PROVIDER_NAME
}

async function setAcmeEmail(email) {
    if (typeof email !== 'string' || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) throw new BoxError(BoxError.BAD_FIELD, 'Invalid email');
    await settings.set(settings.ACME_EMAIL_KEY, email || null);
    await runtime.apply();
}

export default {
    getSetupStep,
    checkDns,
    setDomain,
    getCertificates,
    getConfig,
    setName,
    setAcmeEmail,
};
