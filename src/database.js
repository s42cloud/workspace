import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import logger from './logger.js';
import paths from './paths.js';

const { log } = logger('database');

// The hub keeps users, groups, OpenID clients and settings in one SQLite file. The OpenID records (sessions, grants,
// tokens) stay in the JSON store of oidc/store.js, like on the box.

let gDb = null;

// Each entry runs once, in order. Append new migrations, never edit old ones.
const MIGRATIONS = [
    `CREATE TABLE settings (
        name TEXT PRIMARY KEY,
        value TEXT
    );

    CREATE TABLE users (
        id TEXT PRIMARY KEY,
        username TEXT UNIQUE,
        email TEXT NOT NULL UNIQUE,
        fallbackEmail TEXT NOT NULL DEFAULT '',
        password TEXT NOT NULL DEFAULT '',
        salt TEXT NOT NULL DEFAULT '',
        displayName TEXT NOT NULL DEFAULT '',
        role TEXT NOT NULL DEFAULT 'user',
        active INTEGER NOT NULL DEFAULT 1,
        source TEXT NOT NULL DEFAULT '',
        totpEnabled INTEGER NOT NULL DEFAULT 0,
        totpSecret TEXT NOT NULL DEFAULT '',
        totpBackupCodesJson TEXT NOT NULL DEFAULT '[]',
        avatar BLOB,
        avatarType TEXT,
        creationTime TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE TABLE userGroups (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        creationTime TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE TABLE groupMembers (
        groupId TEXT NOT NULL REFERENCES userGroups(id) ON DELETE CASCADE,
        userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        PRIMARY KEY (groupId, userId)
    );

    CREATE TABLE passkeys (
        id TEXT PRIMARY KEY,
        userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        credentialId TEXT NOT NULL UNIQUE,
        publicKey TEXT NOT NULL,
        counter INTEGER NOT NULL DEFAULT 0,
        transports TEXT NOT NULL DEFAULT '[]',
        name TEXT NOT NULL DEFAULT 'Passkey',
        creationTime TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        lastUsedTime TEXT
    );

    CREATE TABLE appTokens (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        targetUserId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        ownerId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        identifiers TEXT NOT NULL,
        hashedTokens TEXT NOT NULL,
        creationTime TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        expirationTime TEXT,
        lastUsedTime TEXT,
        UNIQUE (name, targetUserId)
    );
    CREATE INDEX appTokens_hashedTokens ON appTokens(hashedTokens);

    CREATE TABLE loginTokens (
        id TEXT PRIMARY KEY,
        accessToken TEXT NOT NULL UNIQUE,
        userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        clientId TEXT NOT NULL,
        oidcContextJson TEXT NOT NULL DEFAULT '{}',
        expirationTime TEXT NOT NULL,
        creationTime TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE TABLE oidcClients (
        id TEXT PRIMARY KEY,
        secret TEXT NOT NULL DEFAULT '',
        name TEXT NOT NULL DEFAULT '',
        appId TEXT NOT NULL DEFAULT '',
        loginRedirectUri TEXT NOT NULL,
        tokenSignatureAlgorithm TEXT NOT NULL DEFAULT 'RS256',
        tokenEndpointAuthMethod TEXT NOT NULL DEFAULT 'client_secret_basic',
        allowTokenExchange INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE apps (
        id TEXT PRIMARY KEY,
        enabled INTEGER NOT NULL DEFAULT 1,
        scimToken TEXT NOT NULL
    );

    CREATE TABLE eventlog (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        action TEXT NOT NULL,
        sourceJson TEXT NOT NULL DEFAULT '{}',
        dataJson TEXT NOT NULL DEFAULT '{}',
        creationTime TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );`,
];

function migrate(db) {
    db.exec('CREATE TABLE IF NOT EXISTS migrations (version INTEGER PRIMARY KEY)');
    const { version } = db.prepare('SELECT COALESCE(MAX(version), 0) AS version FROM migrations').get();

    for (let i = version; i < MIGRATIONS.length; i++) {
        log(`migrate: applying ${i + 1}`);
        db.exec('BEGIN');
        try {
            db.exec(MIGRATIONS[i]);
            db.prepare('INSERT INTO migrations (version) VALUES (?)').run(i + 1);
            db.exec('COMMIT');
        } catch (error) {
            db.exec('ROLLBACK');
            throw error;
        }
    }
}

function open(file = paths.DATABASE_FILE) {
    if (gDb) return gDb;

    if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });

    gDb = new DatabaseSync(file);
    gDb.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    migrate(gDb);

    return gDb;
}

function close() {
    if (!gDb) return;
    gDb.close();
    gDb = null;
}

function db() {
    if (!gDb) throw new Error('database is not open');
    return gDb;
}

function all(sql, ...args) {
    return db().prepare(sql).all(...args);
}

function get(sql, ...args) {
    return db().prepare(sql).get(...args) || null;
}

// returns { changes, lastInsertRowid }
function run(sql, ...args) {
    return db().prepare(sql).run(...args);
}

function transaction(fn) {
    db().exec('BEGIN');
    try {
        const result = fn();
        db().exec('COMMIT');
        return result;
    } catch (error) {
        db().exec('ROLLBACK');
        throw error;
    }
}

function isUniqueError(error) {
    return error?.code === 'ERR_SQLITE_ERROR' && /UNIQUE constraint failed/.test(error.message);
}

export default {
    open,
    close,
    all,
    get,
    run,
    transaction,
    isUniqueError,
};
