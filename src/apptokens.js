import BoxError from './boxerror.js';
import crypto from 'node:crypto';
import database from './database.js';

// App passwords. identifiers are the app ids the password works for (CalDAV, CardDAV, WebDAV and app logins).

function generatePassword() {
    const blocks = [];
    for (let b = 0; b < 4; b++) {
        let block = '';
        for (let i = 0; i < 4; i++) block += String.fromCharCode(97 + crypto.randomInt(26));
        blocks.push(block);
    }
    return blocks.join('-');
}

function removePrivateFields(appPassword) {
    const { id, name, identifiers, creationTime, expirationTime, lastUsedTime } = appPassword;
    return { id, name, identifiers, creationTime, expirationTime, lastUsedTime };
}

function postProcess(row) {
    if (!row) return null;
    row.identifiers = JSON.parse(row.identifiers || '[]');
    return row;
}

function validate(name, identifiers) {
    if (typeof name !== 'string' || name.length < 1) return new BoxError(BoxError.BAD_FIELD, 'name must be atleast 1 char');
    if (name.length >= 200) return new BoxError(BoxError.BAD_FIELD, 'name too long');
    if (!Array.isArray(identifiers) || identifiers.length === 0) return new BoxError(BoxError.BAD_FIELD, 'identifiers must be a non-empty array');
    if (identifiers.some(id => typeof id !== 'string' || id.length < 1 || id.length > 128)) return new BoxError(BoxError.BAD_FIELD, 'identifiers must be non-empty strings');
    if (new Set(identifiers).size !== identifiers.length) return new BoxError(BoxError.BAD_FIELD, 'identifiers must be unique');
    return null;
}

async function get(id) {
    return postProcess(await database.get('SELECT * FROM appTokens WHERE id = ?', id));
}

// returns { id, token }. the token is only known at this point, the database keeps its hash
async function add(userId, identifiers, name, expirationTime) {
    const error = validate(name, identifiers);
    if (error) throw error;

    const id = 'uid-' + crypto.randomUUID();
    const token = generatePassword();
    const hashedTokens = crypto.createHash('sha256').update(token).digest('base64');

    try {
        await database.run('INSERT INTO appTokens (id, name, targetUserId, ownerId, identifiers, hashedTokens, expirationTime) VALUES (?, ?, ?, ?, ?, ?, ?)',
            id, name, userId, userId, JSON.stringify(identifiers), hashedTokens, expirationTime ? new Date(expirationTime) : null);
    } catch (insertError) {
        if (database.isUniqueError(insertError)) throw new BoxError(BoxError.ALREADY_EXISTS, 'name already exists');
        throw insertError;
    }

    return { id, token };
}

async function list(targetUserId) {
    return (await database.all('SELECT * FROM appTokens WHERE targetUserId = ? ORDER BY name', targetUserId)).map(postProcess);
}

async function findByHashedToken(secret) {
    const hashedTokens = crypto.createHash('sha256').update(secret).digest('base64');
    return (await database.all('SELECT * FROM appTokens WHERE hashedTokens = ?', hashedTokens)).map(postProcess);
}

async function del(id) {
    const result = await database.run('DELETE FROM appTokens WHERE id = ?', id);
    if (result.changes !== 1) throw new BoxError(BoxError.NOT_FOUND, 'token not found');
}

async function updateLastUsedTime(id) {
    await database.run('UPDATE appTokens SET lastUsedTime = ? WHERE id = ?', new Date(), id);
}

export default {
    get,
    add,
    list,
    findByHashedToken,
    del,
    updateLastUsedTime,
    removePrivateFields,
};
