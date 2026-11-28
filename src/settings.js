import database from './database.js';

// key value store in the settings table. values are strings, the json helpers store objects

const OIDC_COOKIE_SECRET_KEY = 'oidc_cookie_secret';
const LANGUAGE_KEY = 'language';
const DOMAIN_KEY = 'domain'; // workspace domain. apps run on <subdomain>.<domain>, the workspace on hub.<domain>
const WORKSPACE_NAME_KEY = 'workspace_name';
const ACME_EMAIL_KEY = 'acme_email';
const SESSION_SECRET_KEY = 'session_secret';
const MAIL_TOKEN_KEY = 'mail_token';
const MAIL_RELAY_TOKEN_KEY = 'mail_relay_token';
const MAIL_DOMAIN_KEY = 'mail_domain'; // the mail server name is <mail_subdomain>.<mail_domain>, read by the mail server
const MAIL_SUBDOMAIN_KEY = 'mail_subdomain';

const DEFAULTS = {
    [LANGUAGE_KEY]: 'en',
    [WORKSPACE_NAME_KEY]: 'S42',
};

async function get(name) {
    const row = await database.get('SELECT value FROM settings WHERE name = ?', name);
    return row ? row.value : (DEFAULTS[name] ?? null);
}

async function set(name, value) {
    if (value === null) {
        await database.run('DELETE FROM settings WHERE name = ?', name);
        return;
    }
    await database.run('INSERT INTO settings (name, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)', name, String(value));
}

async function getJson(name) {
    const value = await get(name);
    return value === null ? null : JSON.parse(value);
}

async function setJson(name, value) {
    await set(name, value === null ? null : JSON.stringify(value));
}

export default {
    get,
    set,
    getJson,
    setJson,

    OIDC_COOKIE_SECRET_KEY,
    LANGUAGE_KEY,
    DOMAIN_KEY,
    WORKSPACE_NAME_KEY,
    ACME_EMAIL_KEY,
    SESSION_SECRET_KEY,
    MAIL_TOKEN_KEY,
    MAIL_RELAY_TOKEN_KEY,
    MAIL_DOMAIN_KEY,
    MAIL_SUBDOMAIN_KEY,
};
