import assert from 'node:assert';
import appTokens from './apptokens.js';
import AuditSource from './auditsource.js';
import BoxError from './boxerror.js';
import branding from './branding.js';
import crypto from 'node:crypto';
import database from './database.js';
import eventlog from './eventlog.js';
import logger from './logger.js';
import loginTokens from './login-tokens.js';
import oidcServer from './oidcserver.js';
import passkeys from './passkeys.js';
import qrcode from 'qrcode';
import safe from '@cloudron/safetydance';
import speakeasy from 'speakeasy';
import util from 'node:util';

const { trace } = logger('users');

// Users of the workspace. This is also the user database of the OpenID provider. Ported from the box users.js,
// without LDAP, invites, password reset mails and support logins.

const SOURCE_WEBADMIN = 'webadmin'; // the hub and its OpenID client
const SOURCE_APP = 'app'; // /verify-app-password of the app bridge (CalDAV, CardDAV, WebDAV)
const SOURCE_OIDC = 'oidc'; // OpenID login to an app

const APP_ID_SCOPED_SOURCES = new Set([ SOURCE_APP, SOURCE_OIDC ]);
const APP_PASSWORD_ONLY_SOURCES = new Set([ SOURCE_APP ]);

const ROLE_USER = 'user';
const ROLE_ADMIN = 'admin';
const ROLE_SUPERADMIN = 'owner';
const ORDERED_ROLES = [ ROLE_USER, ROLE_ADMIN, ROLE_SUPERADMIN ];

const SELECT_FIELDS = [ 'id', 'username', 'email', 'fallbackEmail', 'password', 'salt', 'displayName', 'role', 'active', 'source',
    'totpEnabled', 'totpSecret', 'totpBackupCodesJson', 'creationTime', '(avatar IS NOT NULL) AS hasAvatar' ].map(f => f.startsWith('(') ? f : `users.${f}`).join(',');
const UPDATE_FIELDS = new Set([ 'username', 'email', 'fallbackEmail', 'password', 'salt', 'displayName', 'role', 'active', 'totpEnabled', 'totpSecret', 'totpBackupCodes' ]);

const RESERVED_USERNAMES = [ 'admin', 'no-reply', 'postmaster', 'mailer-daemon', 'root', 'hub', 'support' ];

const CRYPTO_SALT_SIZE = 64;
const CRYPTO_ITERATIONS = 10000;
const CRYPTO_KEY_LENGTH = 512;
const CRYPTO_DIGEST = 'sha1'; // same as the box, so password hashes stay portable

const pbkdf2Async = util.promisify(crypto.pbkdf2);

// [error, result] of a synchronous call. safe() returns only the result for functions
function trySync(fn) {
    try {
        return [ null, fn() ];
    } catch (error) {
        return [ error ];
    }
}

function timingSafeEqualString(a, b) {
    const bufA = Buffer.from(String(a));
    const bufB = Buffer.from(String(b));
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
}

function postProcess(row) {
    if (!row) return null;

    const { totpBackupCodesJson, groupIds, ...user } = row;
    user.active = !!user.active;
    user.totpEnabled = !!user.totpEnabled;
    user.hasAvatar = !!user.hasAvatar;
    user.totpBackupCodes = JSON.parse(totpBackupCodesJson || '[]');
    user.groupIds = groupIds ? groupIds.split(',') : [];
    user.external = false;
    return user;
}

function validateUsername(username) {
    if (username.length < 1) return new BoxError(BoxError.BAD_FIELD, 'Username must be atleast 1 char');
    if (username.length >= 200) return new BoxError(BoxError.BAD_FIELD, 'Username too long');
    if (RESERVED_USERNAMES.includes(username)) return new BoxError(BoxError.BAD_FIELD, 'Username is reserved');
    if (/[^a-zA-Z0-9.-]/.test(username)) return new BoxError(BoxError.BAD_FIELD, 'Username can only contain alphanumerals, dot and -');
    if (username.endsWith('.app')) return new BoxError(BoxError.BAD_FIELD, 'Username pattern is reserved for apps');
    return null;
}

function validateEmail(email) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return new BoxError(BoxError.BAD_FIELD, 'Invalid email');
    return null;
}

function validatePassword(password) {
    if (password.length < 8) return new BoxError(BoxError.BAD_FIELD, 'Password must be atleast 8 characters');
    if (password.length > 256) return new BoxError(BoxError.BAD_FIELD, 'Password cannot be more than 256 characters');
    return null;
}

function validateRole(role) {
    if (ORDERED_ROLES.includes(role)) return null;
    return new BoxError(BoxError.BAD_FIELD, `Invalid role '${role}'`);
}

function compareRoles(role1, role2) {
    return ORDERED_ROLES.indexOf(role1) - ORDERED_ROLES.indexOf(role2);
}

function isAdmin(user) {
    return compareRoles(user.role, ROLE_ADMIN) >= 0;
}

// fields that may leave the server
function removePrivateFields(user) {
    return {
        id: user.id,
        username: user.username,
        email: user.email,
        fallbackEmail: user.fallbackEmail,
        displayName: user.displayName,
        groupIds: user.groupIds || [],
        active: user.active,
        role: user.role,
        source: user.source,
        creationTime: user.creationTime,
        totpEnabled: user.totpEnabled,
        hasAvatar: user.hasAvatar,
        isLdapUser: false,
    };
}

async function hashPassword(password) {
    const salt = crypto.randomBytes(CRYPTO_SALT_SIZE);
    const derivedKey = await pbkdf2Async(password, salt, CRYPTO_ITERATIONS, CRYPTO_KEY_LENGTH, CRYPTO_DIGEST);
    return { salt: salt.toString('hex'), password: Buffer.from(derivedKey).toString('hex') };
}

async function verifyPasswordHash(user, password) {
    if (!user.salt || !user.password) return false;
    const derivedKey = await pbkdf2Async(password, Buffer.from(user.salt, 'hex'), CRYPTO_ITERATIONS, CRYPTO_KEY_LENGTH, CRYPTO_DIGEST);
    return timingSafeEqualString(Buffer.from(derivedKey).toString('hex'), user.password);
}

async function add(email, data, auditSource) {
    assert.strictEqual(typeof email, 'string');
    assert(data && typeof data === 'object');
    assert.strictEqual(typeof data.username, 'string');
    assert.strictEqual(typeof data.password, 'string');
    assert(auditSource && typeof auditSource === 'object');

    const username = data.username.toLowerCase();
    const role = data.role || ROLE_USER;
    const displayName = data.displayName || '';
    const fallbackEmail = (data.fallbackEmail || '').toLowerCase();
    email = email.toLowerCase();

    const error = validateUsername(username) || validatePassword(data.password) || validateEmail(email)
        || (fallbackEmail ? validateEmail(fallbackEmail) : null) || validateRole(role);
    if (error) throw error;

    const id = 'uid-' + crypto.randomUUID();
    const hashed = await hashPassword(data.password);

    const [insertError] = trySync(() => database.run('INSERT INTO users (id, username, email, fallbackEmail, password, salt, displayName, role) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        id, username, email, fallbackEmail, hashed.password, hashed.salt, displayName, role));
    if (insertError && database.isUniqueError(insertError)) {
        if (insertError.message.includes('users.email')) throw new BoxError(BoxError.ALREADY_EXISTS, 'email already exists');
        if (insertError.message.includes('users.username')) throw new BoxError(BoxError.ALREADY_EXISTS, 'username already exists');
        throw new BoxError(BoxError.ALREADY_EXISTS, 'user already exists');
    }
    if (insertError) throw insertError;

    if (!auditSource.userId) auditSource.userId = id;
    if (!auditSource.username) auditSource.username = username;
    await eventlog.add('user.add', auditSource, { userId: id, username, email });

    return id;
}

async function isActivated() {
    return database.get('SELECT COUNT(*) AS total FROM users').total !== 0;
}

async function createOwner(email, username, password, displayName, auditSource) {
    if (await isActivated()) throw new BoxError(BoxError.ALREADY_EXISTS, 'Workspace already set up');
    if (!username) throw new BoxError(BoxError.BAD_FIELD, 'Username cannot be empty');

    return await add(email, { username, password, displayName, role: ROLE_SUPERADMIN }, auditSource);
}

function selectWhere(where, ...args) {
    return database.all(`SELECT ${SELECT_FIELDS}, GROUP_CONCAT(groupMembers.groupId) AS groupIds FROM users
        LEFT OUTER JOIN groupMembers ON users.id = groupMembers.userId ${where} GROUP BY users.id ORDER BY users.username`, ...args).map(postProcess);
}

async function list() {
    return selectWhere('');
}

async function get(id) {
    return selectWhere('WHERE users.id = ?', id)[0] || null;
}

async function getByUsername(username) {
    return selectWhere('WHERE users.username = ?', username)[0] || null;
}

async function getByEmail(email) {
    return selectWhere('WHERE users.email = ?', email)[0] || null;
}

async function update(user, data, auditSource) {
    assert.strictEqual(typeof user, 'object');
    assert.strictEqual(typeof data, 'object');
    assert(auditSource && typeof auditSource === 'object');

    let error = null;
    if ('username' in data) {
        data.username = data.username.toLowerCase();
        error = validateUsername(data.username);
    }
    if (!error && 'email' in data) {
        data.email = data.email.toLowerCase();
        error = validateEmail(data.email);
    }
    if (!error && 'fallbackEmail' in data && data.fallbackEmail) {
        data.fallbackEmail = data.fallbackEmail.toLowerCase();
        error = validateEmail(data.fallbackEmail);
    }
    if (!error && 'role' in data) error = validateRole(data.role);
    if (error) throw error;

    const columns = [], args = [];
    for (const [ key, value ] of Object.entries(data)) {
        if (!UPDATE_FIELDS.has(key)) continue;
        if (key === 'totpBackupCodes') {
            columns.push('totpBackupCodesJson = ?');
            args.push(JSON.stringify(value));
        } else {
            columns.push(`${key} = ?`);
            args.push(typeof value === 'boolean' ? (value ? 1 : 0) : value);
        }
    }
    if (columns.length === 0) return;

    const [updateError, result] = trySync(() => database.run(`UPDATE users SET ${columns.join(', ')} WHERE id = ?`, ...args, user.id));
    if (updateError && database.isUniqueError(updateError)) {
        if (updateError.message.includes('users.email')) throw new BoxError(BoxError.ALREADY_EXISTS, 'email already exists');
        throw new BoxError(BoxError.ALREADY_EXISTS, 'username already exists');
    }
    if (updateError) throw updateError;
    if (result.changes !== 1) throw new BoxError(BoxError.NOT_FOUND, 'User not found');

    if (data.active === false && user.username) await oidcServer.revokeByUsername(user.username);

    const changed = Object.keys(data).filter(k => UPDATE_FIELDS.has(k) && ![ 'password', 'salt', 'totpSecret', 'totpBackupCodes' ].includes(k));
    if (changed.length) await eventlog.add('user.update', auditSource, { userId: user.id, fields: changed });
}

async function del(user, auditSource) {
    assert.strictEqual(typeof user, 'object');

    const result = database.run('DELETE FROM users WHERE id = ?', user.id);
    if (result.changes !== 1) throw new BoxError(BoxError.NOT_FOUND, 'User not found');

    if (user.username) await oidcServer.revokeByUsername(user.username);
    await eventlog.add('user.remove', auditSource, { userId: user.id, username: user.username });
}

async function setPassword(user, newPassword, options, auditSource) {
    const error = validatePassword(newPassword);
    if (error) throw error;

    await update(user, await hashPassword(newPassword), auditSource);

    await loginTokens.delByUserId(user.id);
    if (user.username && !options?.keepOidcSessions) await oidcServer.revokeByUsername(user.username);
}

async function verifyTotpOrBackupCode(user, totpToken, auditSource) {
    const verified = speakeasy.totp.verify({ secret: user.totpSecret, encoding: 'base32', token: totpToken, window: 2 });
    if (verified) return;

    const hash = crypto.createHash('sha256').update(totpToken).digest('base64');
    const codes = user.totpBackupCodes || [];
    const idx = codes.findIndex(code => timingSafeEqualString(code, hash));
    if (idx === -1) throw new BoxError(BoxError.INVALID_CREDENTIALS, 'Invalid totpToken');

    const totpBackupCodes = codes.slice(0, idx).concat(codes.slice(idx + 1));
    await update(user, { totpBackupCodes }, auditSource);
    user.totpBackupCodes = totpBackupCodes;
}

async function verifyAppPassword(userId, password, identifier) {
    const now = new Date();
    const hash = crypto.createHash('sha256').update(password).digest('base64');
    const candidates = (await appTokens.list(userId))
        .filter(r => r.identifiers.includes(identifier))
        .filter(r => !r.expirationTime || new Date(r.expirationTime) > now);

    const matched = candidates.find(r => timingSafeEqualString(r.hashedTokens, hash));
    if (!matched) throw new BoxError(BoxError.INVALID_CREDENTIALS, 'Password is not valid');
    return matched;
}

// password is the user password or an app password. options: { appId, totpToken, passkeyResponse, skipTotpCheck }
// throws TWO_FACTOR_REQUIRED with a challenge when the password is right but the second factor is missing
async function verify(user, password, source, options) {
    assert.strictEqual(typeof user, 'object');
    assert.strictEqual(typeof password, 'string');
    assert.strictEqual(typeof source, 'string');
    assert.strictEqual(typeof options, 'object');
    assert.ok(!APP_ID_SCOPED_SOURCES.has(source) || (typeof options.appId === 'string' && options.appId !== ''), 'options.appId must be a non-empty string');

    if (!user.active) throw new BoxError(BoxError.NOT_FOUND, 'User not active');

    const appPasswordScope = APP_ID_SCOPED_SOURCES.has(source) ? options.appId : source;
    const [appPasswordError, matchedPassword] = await safe(verifyAppPassword(user.id, password, appPasswordScope));
    if (!appPasswordError) {
        trace(`verify: ${user.username} matched app password`);
        user.appPasswordLogin = true;
        await appTokens.updateLastUsedTime(matchedPassword.id);
        return user;
    }

    if (APP_PASSWORD_ONLY_SOURCES.has(source)) throw new BoxError(BoxError.INVALID_CREDENTIALS, 'Password is not valid');

    if (!await verifyPasswordHash(user, password)) {
        trace(`verify: ${user.username} provided incorrect password`);
        throw new BoxError(BoxError.INVALID_CREDENTIALS, 'Wrong password');
    }

    if (options.skipTotpCheck) return user;

    const userPasskeys = await passkeys.listByUserId(user.id);
    if (!user.totpEnabled && userPasskeys.length === 0) return user;

    if (user.totpEnabled && options.totpToken) {
        await verifyTotpOrBackupCode(user, options.totpToken, options.auditSource || new AuditSource(user.username, user.id));
    } else if (userPasskeys.length > 0 && options.passkeyResponse) {
        const [passkeyError] = await safe(passkeys.verifyAuthentication(user, options.passkeyResponse));
        if (passkeyError) throw new BoxError(BoxError.INVALID_CREDENTIALS, 'Invalid passkey');
    } else {
        let passkeyOptions = null;
        if (userPasskeys.length > 0) {
            const [optionsError, result] = await safe(passkeys.getAuthenticationOptions(user));
            passkeyOptions = optionsError ? null : result;
        }

        const challenge = { twoFactorRequired: true, totpRequired: user.totpEnabled, passkeyOptions };
        throw new BoxError(BoxError.TWO_FACTOR_REQUIRED, '2FA required', { challenge });
    }

    return user;
}

async function verifyWithId(id, password, source, options) {
    const user = await get(id);
    if (!user) throw new BoxError(BoxError.NOT_FOUND, 'User not found');
    return await verify(user, password, source, options);
}

async function verifyWithUsername(username, password, source, options) {
    const user = await getByUsername(username.toLowerCase());
    if (!user) throw new BoxError(BoxError.NOT_FOUND, 'User not found');
    return await verify(user, password, source, options);
}

async function verifyWithEmail(email, password, source, options) {
    const user = await getByEmail(email.toLowerCase());
    if (!user) throw new BoxError(BoxError.NOT_FOUND, 'User not found');
    return await verify(user, password, source, options);
}

async function notifyLoginLocation() {
    // there is no outgoing mail yet
}

function generateTotpBackupCode() {
    const blocks = [];
    for (let b = 0; b < 2; b++) {
        let block = '';
        for (let i = 0; i < 4; i++) block += String.fromCharCode(97 + crypto.randomInt(26));
        blocks.push(block);
    }
    return blocks.join('-');
}

async function setTotpSecret(user, auditSource) {
    if (user.totpEnabled) throw new BoxError(BoxError.ALREADY_EXISTS, '2FA is already enabled');

    const name = await branding.getWorkspaceName();
    const secret = speakeasy.generateSecret({ name: `${name} (${user.username})` });

    await update(user, { totpSecret: secret.base32, totpEnabled: false }, auditSource);

    const dataUrl = await qrcode.toDataURL(secret.otpauth_url);
    return { secret: secret.base32, qrcode: dataUrl };
}

async function enableTotp(user, totpToken, auditSource) {
    if (user.totpEnabled) throw new BoxError(BoxError.ALREADY_EXISTS, '2FA already enabled');

    const verified = speakeasy.totp.verify({ secret: user.totpSecret, encoding: 'base32', token: totpToken, window: 2 });
    if (!verified) throw new BoxError(BoxError.INVALID_CREDENTIALS, 'Invalid 2FA code');

    const backupCodes = [], totpBackupCodes = [];
    for (let i = 0; i < 8; i++) {
        const code = generateTotpBackupCode();
        backupCodes.push(code);
        totpBackupCodes.push(crypto.createHash('sha256').update(code).digest('base64'));
    }

    await update(user, { totpEnabled: true, totpBackupCodes }, auditSource);

    return { backupCodes };
}

async function disableTotp(user, auditSource) {
    await update(user, { totpEnabled: false, totpSecret: '', totpBackupCodes: [] }, auditSource);
}

// { buffer, contentType } or null
async function getAvatar(user) {
    const row = database.get('SELECT avatar, avatarType FROM users WHERE id = ?', user.id);
    if (!row) throw new BoxError(BoxError.NOT_FOUND, 'User not found');
    if (!row.avatar) return null;
    return { buffer: Buffer.from(row.avatar), contentType: row.avatarType || 'image/png' };
}

async function setAvatar(user, avatar, contentType = 'image/png') {
    assert(Buffer.isBuffer(avatar) || avatar === null);
    database.run('UPDATE users SET avatar = ?, avatarType = ? WHERE id = ?', avatar, avatar ? contentType : null, user.id);
}

function parseDisplayName(displayName) {
    const middleName = '';
    const idx = displayName.indexOf(' ');
    if (idx === -1) return { firstName: displayName, lastName: '', middleName };
    return { firstName: displayName.substring(0, idx), lastName: displayName.substring(idx + 1), middleName };
}

export default {
    add,
    createOwner,
    isActivated,
    list,
    get,
    getByUsername,
    getByEmail,
    update,
    del,
    setPassword,
    verify,
    verifyWithId,
    verifyWithUsername,
    verifyWithEmail,
    verifyTotpOrBackupCode,
    notifyLoginLocation,
    setTotpSecret,
    enableTotp,
    disableTotp,
    getAvatar,
    setAvatar,
    parseDisplayName,
    removePrivateFields,
    compareRoles,
    isAdmin,

    SOURCE_WEBADMIN,
    SOURCE_APP,
    SOURCE_OIDC,
    ROLE_USER,
    ROLE_ADMIN,
    ROLE_SUPERADMIN,
};
