import constants from './constants.js';
import crypto from 'node:crypto';
import database from './database.js';
import dns from 'node:dns/promises';
import logger from './logger.js';
import safe from '@cloudron/safetydance';
import settings from './settings.js';
import users from './users.js';

const { log } = logger('mail');

// The mail server (haraka, dovecot) runs in its own container (compose.yaml). It reads the mail domain (tables
// domains, mail), the mailboxes and its own name (settings mail_domain, mail_subdomain) from the database and checks
// logins at /verify-email of the workspace (appbridge.js). Mailboxes are added and removed with its REST API, which also
// sets up their spam and search state. Every user with a username has the mailbox <username>@<domain>. The mail server
// name is hub.<domain>, so it uses that certificate (supervisor.js).

const MAIL_ORIGIN = process.env.S42_MAIL_ORIGIN || 'http://mail:3000';
const SYNC_RETRY_MS = 15 * 1000;
const DKIM_SELECTOR = 's42';
const OWNERTYPE_USER = 'user';
const TYPE_MAILBOX = 'mailbox';

let gSyncTimer = null;
let gSyncRunning = false;
let gSyncAgain = false;

async function getOrCreateSecret(key) {
    let value = await settings.get(key);
    if (!value) {
        value = crypto.randomBytes(32).toString('hex');
        await settings.set(key, value);
    }
    return value;
}

// the mail server starts with these: token for its REST API, relayToken for sending without a mailbox
async function getTokens() {
    return {
        token: await getOrCreateSecret(settings.MAIL_TOKEN_KEY),
        relayToken: await getOrCreateSecret(settings.MAIL_RELAY_TOKEN_KEY),
    };
}

function generateDkimKey() {
    return crypto.generateKeyPairSync('rsa', {
        modulusLength: 2048,
        publicKeyEncoding: { type: 'spki', format: 'pem' },
        privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
}

// the domain receives mail (inbound) and sends it directly, with a DKIM key generated once
async function addDomain(domain) {
    await database.run('INSERT IGNORE INTO domains (domain, zoneName, provider, configJson, tlsConfigJson, wellKnownJson) VALUES (?, ?, ?, ?, ?, ?)',
        domain, domain, 'noop', '{}', '{}', '{}');

    if (await database.get('SELECT domain FROM mail WHERE domain = ?', domain)) return;

    await database.run('INSERT IGNORE INTO mail (domain, inbound, catchAllJson, relayJson, bannerJson, dkimKeyJson, dkimSelector) VALUES (?, ?, ?, ?, ?, ?, ?)',
        domain, 1, '[]', JSON.stringify({ provider: 'cloudron-smtp' }), JSON.stringify({ text: null, html: null }), JSON.stringify(generateDkimKey()), DKIM_SELECTOR);
    log(`addDomain: added ${domain}`);
}

// called with the workspace domain at startup and when it changes
async function setup(domain) {
    await getTokens();
    if (!domain) return;

    await addDomain(domain);
    await settings.set(settings.MAIL_DOMAIN_KEY, domain);
    await settings.set(settings.MAIL_SUBDOMAIN_KEY, constants.HUB_SUBDOMAIN);

    scheduleSync();
}

async function getMailbox(name, domain) {
    const row = await database.get(`SELECT mailboxes.name, mailboxes.domain, mailboxes.ownerId, mailboxes.active, mailboxes.enablePop3, mailboxes.storageQuota
        FROM mailboxes JOIN mail ON mail.domain = mailboxes.domain WHERE mailboxes.name = ? AND mailboxes.domain = ? AND mailboxes.type = ? AND mail.inbound`,
    name.toLowerCase(), domain.toLowerCase(), TYPE_MAILBOX);
    if (!row) return null;
    return { name: row.name, domain: row.domain, ownerId: row.ownerId, active: !!row.active, enablePop3: !!row.enablePop3, storageQuota: Number(row.storageQuota) || 0 };
}

async function listMailboxesByUserId(userId) {
    const rows = await database.all('SELECT name, domain, storageQuota, messagesQuota FROM mailboxes WHERE type = ? AND ownerType = ? AND ownerId = ? AND active ORDER BY name, domain',
        TYPE_MAILBOX, OWNERTYPE_USER, userId);
    return rows.map(row => ({ name: row.name, domain: row.domain, storageQuota: Number(row.storageQuota) || 0, messagesQuota: Number(row.messagesQuota) || 0, aliases: [] }));
}

// REST API of the mail server. returns { status, body }
async function request(method, pathname, { query = {}, body } = {}) {
    const { token } = await getTokens();
    const url = new URL(pathname, MAIL_ORIGIN);
    for (const [ key, value ] of Object.entries(query)) url.searchParams.set(key, value);
    url.searchParams.set('access_token', token);

    // the mail server logs who made a change
    const headers = { 'x-cloudron-audit-source': encodeURIComponent(JSON.stringify({ username: 'workspace', ip: '127.0.0.1' })) };
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    const response = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30000) });
    const text = await response.text();
    return { status: response.status, body: safe.JSON.parse(text) || {} };
}

// mailboxes of removed users go away with their mails
async function syncMailboxes() {
    const domain = await settings.get(settings.MAIL_DOMAIN_KEY);
    if (!domain) return;

    const userList = (await users.list()).filter(user => user.username);
    const userIds = new Set(userList.map(user => user.id));
    const existing = await database.all('SELECT name, ownerId FROM mailboxes WHERE domain = ? AND type = ? AND ownerType = ?', domain, TYPE_MAILBOX, OWNERTYPE_USER);
    const mailboxesPath = `/mail/${encodeURIComponent(domain)}/mailboxes`;

    for (const user of userList) {
        const name = user.username.toLowerCase();
        if (existing.some(mailbox => mailbox.name === name)) continue;

        const { status, body } = await request('POST', mailboxesPath, {
            body: { name, ownerId: user.id, ownerType: OWNERTYPE_USER, active: true, enablePop3: false, storageQuota: 0, messagesQuota: 0 },
        });
        if (status >= 300 && status !== 409) throw new Error(`adding mailbox ${name}@${domain} failed with ${status}: ${body.message || ''}`);
        log(`syncMailboxes: added ${name}@${domain}`);
    }

    for (const mailbox of existing) {
        if (userIds.has(mailbox.ownerId)) continue;

        const { status, body } = await request('DELETE', `${mailboxesPath}/${encodeURIComponent(mailbox.name)}`, { body: { deleteMails: true } });
        if (status >= 300 && status !== 404) throw new Error(`removing mailbox ${mailbox.name}@${domain} failed with ${status}: ${body.message || ''}`);
        log(`syncMailboxes: removed ${mailbox.name}@${domain}`);
    }
}

// runs syncMailboxes in the background and retries until the mail server answers
function scheduleSync() {
    if (gSyncRunning) {
        gSyncAgain = true;
        return;
    }
    if (gSyncTimer) clearTimeout(gSyncTimer);
    gSyncTimer = null;

    gSyncRunning = true;
    syncMailboxes().then(function () {
        gSyncRunning = false;
        if (gSyncAgain) {
            gSyncAgain = false;
            scheduleSync();
        }
    }, function (error) {
        gSyncRunning = false;
        gSyncAgain = false;
        log(`syncMailboxes: ${error.cause?.code || error.message}, retrying`);
        gSyncTimer = setTimeout(scheduleSync, SYNC_RETRY_MS);
        gSyncTimer.unref();
    });
}

// [] if the name has no records of the type
async function lookup(resolve, name) {
    const [error, result] = await safe(resolve(name));
    if (error?.code === 'ENOTFOUND' || error?.code === 'ENODATA') return [];
    if (error) throw new Error(`DNS lookup of ${name} failed: ${error.code || error.message}`);
    return result;
}

function normalizeName(name) {
    return name.toLowerCase().replace(/\.$/, '');
}

// sets found (what the name has now) and ok. another SPF record passes if it allows the mail server name, the key of
// the DKIM record has to match, any DMARC policy passes
async function checkDnsRecord(record, mailServerName) {
    if (record.type === 'MX') {
        record.found = (await lookup(dns.resolveMx, record.name)).map(mx => `${mx.priority} ${normalizeName(mx.exchange)}`);
        record.ok = record.found.some(mx => mx.split(' ')[1] === mailServerName);
    } else if (record.type === 'PTR') {
        record.found = (await lookup(dns.reverse, record.name)).map(normalizeName);
        record.ok = record.found.includes(mailServerName);
    } else {
        const tag = record.value.split(/[ ;]/)[0];
        record.found = (await lookup(dns.resolveTxt, record.name)).map(chunks => chunks.join('')).filter(txt => txt.startsWith(tag));
        if (tag === 'v=spf1') record.ok = record.found.some(txt => txt.includes(`a:${mailServerName}`));
        else if (tag === 'v=DKIM1') record.ok = record.found.some(txt => txt.replace(/\s/g, '').includes(record.value.split('p=')[1]));
        else record.ok = record.found.length > 0;
    }
}

async function checkDnsRecords(domain, records) {
    const mailServerName = `${constants.HUB_SUBDOMAIN}.${domain}`;

    for (const record of records) {
        const [error] = await safe(checkDnsRecord(record, mailServerName));
        if (error) Object.assign(record, { found: [], ok: false, error: error.message });
    }

    return records;
}

// the records the domain needs for mail. the reverse record (PTR) of the server IP is set at the hosting provider,
// without it other mail servers take the mail for spam. check also looks them up
async function getDnsRecords(domain, { check = false } = {}) {
    const row = await database.get('SELECT dkimKeyJson, dkimSelector FROM mail WHERE domain = ?', domain);
    if (!row) return [];

    const mailServerName = `${constants.HUB_SUBDOMAIN}.${domain}`;
    const publicKey = (safe.JSON.parse(row.dkimKeyJson)?.publicKey || '').split('\n').filter(line => line && !line.startsWith('-----')).join('');
    const [, serverIps] = await safe(lookup(dns.resolve4, mailServerName));
    const serverIp = serverIps?.[0];

    const records = [
        { type: 'MX', name: domain, value: `10 ${mailServerName}` },
        { type: 'TXT', name: domain, value: `v=spf1 a:${mailServerName} ~all` },
        { type: 'TXT', name: `${row.dkimSelector}._domainkey.${domain}`, value: `v=DKIM1; t=s; p=${publicKey}` },
        { type: 'TXT', name: `_dmarc.${domain}`, value: 'v=DMARC1; p=none' },
    ];
    if (serverIp) records.push({ type: 'PTR', name: serverIp, value: mailServerName });

    return check ? await checkDnsRecords(domain, records) : records;
}

// for the webmail app. "mail" is the mail server container, these ports are without TLS
function emailEnv() {
    return {
        CLOUDRON_EMAIL_SMTP_SERVER: 'mail',
        CLOUDRON_EMAIL_SMTP_PORT: '2525',
        CLOUDRON_EMAIL_IMAP_SERVER: 'mail',
        CLOUDRON_EMAIL_IMAP_PORT: '9393',
        CLOUDRON_EMAIL_SIEVE_SERVER: 'mail',
        CLOUDRON_EMAIL_SIEVE_PORT: '4190',
    };
}

export default {
    getTokens,
    setup,
    getMailbox,
    listMailboxesByUserId,
    request,
    scheduleSync,
    getDnsRecords,
    emailEnv,
};
