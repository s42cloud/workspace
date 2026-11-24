import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import paths from '../paths.js';
import safe from '@cloudron/safetydance';

// Storage backend for OpenID records. The JSON implementation keeps one file per kind in paths.OIDC_STORE_DIR. The format
// is the one oidc-provider wrote before we had our own implementation, so files from before keep working (and a rollback
// can still read ours):
//   { [id]: { id, expiresAt, payload: { jti, kind, iat, exp, ... }, consumed } }
// records.js knows what is inside the payload. This file only stores opaque records by kind, id, expiry and consumed flag.
// A later MySQL backend only has to implement this API.

const KINDS = Object.freeze({
    SESSION: 'Session',
    INTERACTION: 'Interaction',
    GRANT: 'Grant',
    AUTHORIZATION_CODE: 'AuthorizationCode',
    ACCESS_TOKEN: 'AccessToken',
    REFRESH_TOKEN: 'RefreshToken',
    DEVICE_CODE: 'DeviceCode',
});

const NAMES = new Set(Object.values(KINDS));

const gTables = new Map(); // kind => Promise<object>. the promise is cached so concurrent first loads share one table
const gLocks = new Map(); // kind => Promise of the last queued update

function filePath(kind) {
    return path.join(paths.OIDC_STORE_DIR, `${kind}.json`);
}

function assertKind(kind) {
    assert.strictEqual(typeof kind, 'string');
    assert(NAMES.has(kind), `unknown OIDC record kind ${kind}`);
}

async function readTable(kind) {
    const [error, data] = await safe(fs.promises.readFile(filePath(kind), 'utf8'));
    if (error) return {};
    return safe.JSON.parse(data) || {}; // reset table if file corrupt
}

async function getTable(kind) {
    assertKind(kind);

    if (!gTables.has(kind)) gTables.set(kind, readTable(kind));
    return await gTables.get(kind);
}

async function saveTable(kind) {
    const data = await getTable(kind);
    const tmpPath = `${filePath(kind)}.tmp`;
    await fs.promises.mkdir(paths.OIDC_STORE_DIR, { recursive: true });
    await fs.promises.writeFile(tmpPath, JSON.stringify(data, null, 2), 'utf8');
    await fs.promises.rename(tmpPath, filePath(kind));
}

// runs action(table) and saves the table. updates of a file are serialized, so that read-check-modify in action is atomic
async function mutate(kind, action) {
    assertKind(kind);
    assert.strictEqual(typeof action, 'function');

    const previous = gLocks.get(kind) || Promise.resolve();
    const current = previous.then(async function () {
        const table = await getTable(kind);
        const result = await action(table);
        await saveTable(kind);
        return result;
    });
    gLocks.set(kind, current.catch(function () {})); // a failed update must not block the next one

    return await current;
}

function isExpiredRecord(record, now = Date.now()) {
    assert.strictEqual(typeof record, 'object');

    if (!record.expiresAt) return false;
    return new Date(record.expiresAt).getTime() <= now;
}

// returns the record { id, expiresAt, payload, consumed } or null
async function get(kind, id) {
    assertKind(kind);
    assert.strictEqual(typeof id, 'string');

    const table = await getTable(kind);
    return Object.hasOwn(table, id) ? table[id] : null;
}

// returns the first record whose payload has field set to value or null
async function findBy(kind, field, value) {
    assertKind(kind);
    assert.strictEqual(typeof field, 'string');

    const table = await getTable(kind);
    return Object.values(table).find(record => (record.payload || {})[field] === value) || null;
}

async function list(kind) {
    assertKind(kind);

    return Object.values(await getTable(kind));
}

// writes payload as a record. the payload has the id in jti and its expiry in exp. a record that was consumed stays
// consumed, so that saving it again cannot make a used code or token valid again
async function put(kind, payload) {
    assertKind(kind);
    assert.strictEqual(typeof payload, 'object');
    assert.strictEqual(typeof payload.jti, 'string');
    assert.strictEqual(typeof payload.exp, 'number');

    await mutate(kind, function (table) {
        const consumed = Object.hasOwn(table, payload.jti) && !!table[payload.jti].consumed;
        table[payload.jti] = { id: payload.jti, expiresAt: new Date(payload.exp * 1000), payload, consumed };
    });
}

// marks a record as used. returns false if it does not exist or was used before
async function consume(kind, id) {
    assertKind(kind);
    assert.strictEqual(typeof id, 'string');

    return await mutate(kind, function (table) {
        if (!Object.hasOwn(table, id) || table[id].consumed) return false;
        table[id].consumed = true;
        return true;
    });
}

// atomically checks and removes a record. returns the payload if predicate(record) is true, null otherwise
async function take(kind, id, predicate) {
    assertKind(kind);
    assert.strictEqual(typeof id, 'string');
    assert.strictEqual(typeof predicate, 'function');

    return await mutate(kind, function (table) {
        const record = table[id];
        if (!record || !predicate(record)) return null;

        delete table[id];
        return record.payload || null;
    });
}

async function remove(kind, id) {
    assertKind(kind);
    assert.strictEqual(typeof id, 'string');

    await mutate(kind, function (table) { delete table[id]; });
}

// removes all records whose payload has field set to value. returns the number of removed records
async function removeBy(kind, field, value) {
    assertKind(kind);
    assert.strictEqual(typeof field, 'string');

    return await mutate(kind, function (table) {
        const ids = Object.keys(table).filter(id => (table[id].payload || {})[field] === value);
        for (const id of ids) delete table[id];
        return ids.length;
    });
}

// removes expired records and records without expiry (every kind of record has one)
async function removeExpired(kind) {
    assertKind(kind);

    const now = Date.now();
    await mutate(kind, function (table) {
        for (const id of Object.keys(table)) {
            if (!table[id].expiresAt || isExpiredRecord(table[id], now)) delete table[id];
        }
    });
}

// test helper to write a raw record
async function _putRecord(kind, record) {
    assertKind(kind);
    assert.strictEqual(typeof record.id, 'string');

    await mutate(kind, function (table) { table[record.id] = record; });
}

// test helper to update one raw record atomically
async function _update(kind, id, action) {
    assertKind(kind);
    assert.strictEqual(typeof id, 'string');
    assert.strictEqual(typeof action, 'function');

    return await mutate(kind, function (table) {
        const record = table[id];
        if (!record) return null;
        return action(record);
    });
}

// drops the in-memory tables. the next access reads the files again
function _reset() {
    gTables.clear();
    gLocks.clear();
}

export default {
    KINDS,

    get,
    findBy,
    list,
    put,
    consume,
    take,
    remove,
    removeBy,
    removeExpired,

    _putRecord,
    _update,
    _reset,
};
