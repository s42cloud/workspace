import logger from './logger.js';
import mysql from 'mysql2/promise';

const { log } = logger('database');

// The workspace keeps users, groups, OpenID clients and settings in MySQL, which it shares with the mail server. The tables
// the mail server reads or writes (users, userGroups, groupMembers, settings, eventlog and the mail tables) have the
// columns it expects. The OpenID records (sessions, grants, tokens) stay in the JSON store of oidc/store.js.

const DATABASE_NAME = 'box'; // the mail server expects this name

const gConfig = {
    host: process.env.S42_MYSQL_HOST || '127.0.0.1',
    port: Number(process.env.S42_MYSQL_PORT) || 3306,
    user: 'root',
    password: process.env.S42_MYSQL_PASSWORD || 'password', // the mail addon has root/password built in
};

let gPool = null;

// no migrations yet, every statement is idempotent
const SCHEMA = [
    `CREATE TABLE IF NOT EXISTS settings (
        name VARCHAR(128) NOT NULL,
        value MEDIUMTEXT,
        valueBlob MEDIUMBLOB,
        PRIMARY KEY (name)
    )`,

    `CREATE TABLE IF NOT EXISTS users (
        id VARCHAR(128) NOT NULL,
        username VARCHAR(254) UNIQUE,
        email VARCHAR(254) NOT NULL UNIQUE,
        fallbackEmail VARCHAR(512) NOT NULL DEFAULT '',
        password VARCHAR(1024) NOT NULL DEFAULT '',
        salt VARCHAR(512) NOT NULL DEFAULT '',
        displayName VARCHAR(512) NOT NULL DEFAULT '',
        role VARCHAR(32) NOT NULL DEFAULT 'user',
        active BOOLEAN NOT NULL DEFAULT 1,
        source VARCHAR(128) NOT NULL DEFAULT '',
        totpEnabled BOOLEAN NOT NULL DEFAULT 0,
        totpSecret VARCHAR(128) NOT NULL DEFAULT '',
        totpBackupCodesJson TEXT,
        avatar MEDIUMBLOB,
        avatarType VARCHAR(64),
        creationTime TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (id)
    )`,

    `CREATE TABLE IF NOT EXISTS userGroups (
        id VARCHAR(128) NOT NULL,
        name VARCHAR(254) NOT NULL UNIQUE,
        creationTime TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (id)
    )`,

    `CREATE TABLE IF NOT EXISTS groupMembers (
        groupId VARCHAR(128) NOT NULL,
        userId VARCHAR(128) NOT NULL,
        FOREIGN KEY (groupId) REFERENCES userGroups(id) ON DELETE CASCADE,
        FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE,
        PRIMARY KEY (groupId, userId)
    )`,

    `CREATE TABLE IF NOT EXISTS passkeys (
        id VARCHAR(128) NOT NULL,
        userId VARCHAR(128) NOT NULL,
        credentialId VARCHAR(512) NOT NULL UNIQUE,
        publicKey TEXT NOT NULL,
        counter BIGINT NOT NULL DEFAULT 0,
        transports TEXT,
        name VARCHAR(254) NOT NULL DEFAULT 'Passkey',
        creationTime TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        lastUsedTime TIMESTAMP NULL,
        FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE,
        PRIMARY KEY (id)
    )`,

    `CREATE TABLE IF NOT EXISTS appTokens (
        id VARCHAR(128) NOT NULL,
        name VARCHAR(254) NOT NULL,
        targetUserId VARCHAR(128) NOT NULL,
        ownerId VARCHAR(128) NOT NULL,
        identifiers TEXT NOT NULL,
        hashedTokens VARCHAR(128) NOT NULL,
        creationTime TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        expirationTime TIMESTAMP NULL,
        lastUsedTime TIMESTAMP NULL,
        FOREIGN KEY (targetUserId) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (ownerId) REFERENCES users(id) ON DELETE CASCADE,
        UNIQUE (name, targetUserId),
        INDEX appTokens_hashedTokens (hashedTokens),
        PRIMARY KEY (id)
    )`,

    `CREATE TABLE IF NOT EXISTS loginTokens (
        id VARCHAR(128) NOT NULL,
        accessToken VARCHAR(512) NOT NULL UNIQUE,
        userId VARCHAR(128) NOT NULL,
        clientId VARCHAR(128) NOT NULL,
        oidcContextJson TEXT,
        expirationTime TIMESTAMP NOT NULL,
        creationTime TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE,
        PRIMARY KEY (id)
    )`,

    `CREATE TABLE IF NOT EXISTS oidcClients (
        id VARCHAR(128) NOT NULL,
        secret VARCHAR(512) NOT NULL DEFAULT '',
        name VARCHAR(512) NOT NULL DEFAULT '',
        appId VARCHAR(128) NOT NULL DEFAULT '',
        loginRedirectUri TEXT NOT NULL,
        tokenSignatureAlgorithm VARCHAR(16) NOT NULL DEFAULT 'RS256',
        tokenEndpointAuthMethod VARCHAR(32) NOT NULL DEFAULT 'client_secret_basic',
        allowTokenExchange BOOLEAN NOT NULL DEFAULT 0,
        PRIMARY KEY (id)
    )`,

    `CREATE TABLE IF NOT EXISTS apps (
        id VARCHAR(128) NOT NULL,
        enabled BOOLEAN NOT NULL DEFAULT 1,
        scimToken VARCHAR(128) NOT NULL,
        PRIMARY KEY (id)
    )`,

    `CREATE TABLE IF NOT EXISTS eventlog (
        id VARCHAR(128) NOT NULL,
        action VARCHAR(128) NOT NULL,
        sourceJson MEDIUMTEXT,
        dataJson MEDIUMTEXT,
        creationTime TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        INDEX creationTime_index (creationTime),
        PRIMARY KEY (id)
    )`,

    // the mail tables. the mail server manages their rows, the workspace adds the domain and the mailboxes (mail.js)
    `CREATE TABLE IF NOT EXISTS domains (
        domain VARCHAR(128) NOT NULL,
        zoneName VARCHAR(128) NOT NULL,
        provider VARCHAR(16) NOT NULL,
        configJson MEDIUMTEXT,
        tlsConfigJson MEDIUMTEXT,
        wellKnownJson MEDIUMTEXT,
        fallbackCertificateJson LONGTEXT,
        PRIMARY KEY (domain)
    )`,

    `CREATE TABLE IF NOT EXISTS mail (
        domain VARCHAR(128) NOT NULL,
        inbound BOOLEAN DEFAULT 0,
        splitDelivery BOOLEAN NOT NULL DEFAULT 0,
        catchAllJson MEDIUMTEXT,
        relayJson MEDIUMTEXT,
        bannerJson MEDIUMTEXT,
        dkimKeyJson LONGTEXT,
        dkimSelector VARCHAR(128) NOT NULL DEFAULT 'cloudron',
        aliasOf VARCHAR(128) DEFAULT NULL,
        FOREIGN KEY (domain) REFERENCES domains(domain),
        FOREIGN KEY (aliasOf) REFERENCES mail(domain),
        PRIMARY KEY (domain)
    )`,

    `CREATE TABLE IF NOT EXISTS mailboxes (
        name VARCHAR(128) NOT NULL,
        type VARCHAR(16) NOT NULL,
        ownerId VARCHAR(128) NOT NULL,
        ownerType VARCHAR(16) NOT NULL,
        aliasName VARCHAR(128),
        aliasDomain VARCHAR(128),
        restrictToForwards BOOLEAN DEFAULT 0,
        forwardsJson MEDIUMTEXT,
        skipInbox BOOLEAN NOT NULL DEFAULT 0,
        creationTime TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        domain VARCHAR(128),
        active BOOLEAN DEFAULT 1,
        skipFromValidation BOOLEAN DEFAULT 0,
        enablePop3 BOOLEAN DEFAULT 0,
        storageQuota BIGINT DEFAULT 0,
        messagesQuota BIGINT DEFAULT 0,
        notes TEXT,
        whitelistJson TEXT,
        blacklistJson TEXT,
        listOptionsJson TEXT,
        FOREIGN KEY (domain) REFERENCES mail(domain),
        FOREIGN KEY (aliasDomain) REFERENCES mail(domain),
        UNIQUE mailboxes_name_domain_unique_index (name, domain)
    )`,

    `CREATE TABLE IF NOT EXISTS mailingListMembers (
        listName VARCHAR(128) NOT NULL,
        listDomain VARCHAR(128) NOT NULL,
        memberType VARCHAR(16) NOT NULL,
        memberId VARCHAR(255) NOT NULL,
        creationTime TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (listName, listDomain) REFERENCES mailboxes(name, domain) ON DELETE CASCADE,
        UNIQUE (listName, listDomain, memberType, memberId),
        INDEX mailingListMembers_member_index (memberType, memberId)
    )`,

    `CREATE TABLE IF NOT EXISTS mailRelayTokens (
        id VARCHAR(128) NOT NULL,
        domain VARCHAR(128) NOT NULL,
        name VARCHAR(64) DEFAULT '',
        accessToken VARCHAR(128) NOT NULL UNIQUE,
        creationTime TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        lastUsedTime TIMESTAMP NULL DEFAULT NULL,
        INDEX mailRelayTokens_domain_index (domain),
        FOREIGN KEY (domain) REFERENCES mail(domain),
        PRIMARY KEY (id)
    )`,

    `CREATE TABLE IF NOT EXISTS mailSettings (
        name VARCHAR(128) NOT NULL,
        value TEXT,
        PRIMARY KEY (name)
    )`,

    `CREATE TABLE IF NOT EXISTS mailEventlog (
        id BIGINT NOT NULL AUTO_INCREMENT,
        ts TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        type VARCHAR(64) NOT NULL,
        direction VARCHAR(32),
        uuid VARCHAR(128),
        messageId TEXT,
        mailFrom TEXT,
        rcptToJson MEDIUMTEXT,
        spamStatus TEXT,
        dataJson MEDIUMTEXT,
        mailbox VARCHAR(254),
        quotaPercent INTEGER,
        INDEX mailEventlog_ts_index (ts),
        INDEX mailEventlog_type_index (type),
        INDEX mailEventlog_mailbox_index (mailbox),
        PRIMARY KEY (id)
    )`,
];

async function waitForServer() {
    for (let attempt = 1; ; attempt++) {
        try {
            return await mysql.createConnection(gConfig);
        } catch (error) {
            if (attempt === 60) throw error;
            if (attempt === 1) log(`waiting for mysql on ${gConfig.host}:${gConfig.port}: ${error.message}`);
            await new Promise(resolve => setTimeout(resolve, 1000));
        }
    }
}

async function initialize() {
    if (gPool) return;

    const connection = await waitForServer();
    await connection.query(`CREATE DATABASE IF NOT EXISTS ${DATABASE_NAME} CHARACTER SET utf8mb4 COLLATE utf8mb4_bin`);
    await connection.end();

    gPool = mysql.createPool({
        ...gConfig,
        database: DATABASE_NAME,
        connectionLimit: 5,
        waitForConnections: true,
        timezone: 'Z',
        charset: 'utf8mb4',
    });

    gPool.on('connection', async function (connection) {
        const conn = connection.promise();
        try {
            await conn.query('SET SESSION sql_mode = \'strict_all_tables\'');
            await conn.query('SET SESSION group_concat_max_len = 360000'); // the member ids of the groups
        } catch (error) {
            log(`failed to set up connection ${connection.threadId}:`, error.message);
        }
    });

    for (const statement of SCHEMA) await gPool.query(statement);
}

async function uninitialize() {
    if (!gPool) return;
    await gPool.end();
    gPool = null;
}

function pool() {
    if (!gPool) throw new Error('database is not initialized');
    return gPool;
}

async function all(sql, ...args) {
    const [rows] = await pool().query(sql, args);
    return rows;
}

async function get(sql, ...args) {
    return (await all(sql, ...args))[0] || null;
}

// returns { changes }
async function run(sql, ...args) {
    const [result] = await pool().query(sql, args);
    return { changes: result.affectedRows };
}

// fn gets query(sql, ...args) on one connection. everything in fn is rolled back when it throws
async function transaction(fn) {
    const connection = await pool().getConnection();
    try {
        await connection.beginTransaction();
        const result = await fn(async (sql, ...args) => (await connection.query(sql, args))[0]);
        await connection.commit();
        return result;
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
}

function isUniqueError(error) {
    return error?.code === 'ER_DUP_ENTRY';
}

export default {
    initialize,
    uninitialize,
    all,
    get,
    run,
    transaction,
    isUniqueError,
};
