import crypto from 'node:crypto';
import database from './database.js';

// One-time tokens the setup hands to the browser, so that the IdP signs in the new admin without the password.
// The box also uses these for dashboard sessions. The hub has no such clients, see oidcclients.js.

function postProcess(row) {
    if (!row) return null;
    const { oidcContextJson, ...token } = row;
    token.oidcContext = JSON.parse(oidcContextJson || '{}');
    return token;
}

async function add({ clientId, userId, expirationTime, accessToken = null, oidcContext = {} }) {
    const id = 'lt-' + crypto.randomUUID();
    const token = accessToken || crypto.randomBytes(32).toString('base64url');

    database.run('INSERT INTO loginTokens (id, accessToken, userId, clientId, oidcContextJson, expirationTime) VALUES (?, ?, ?, ?, ?, ?)',
        id, token, userId, clientId, JSON.stringify(oidcContext), new Date(expirationTime).toISOString());

    return { id, accessToken: token };
}

async function getByAccessToken(accessToken) {
    const token = postProcess(database.get('SELECT * FROM loginTokens WHERE accessToken = ?', accessToken));
    if (!token) return null;
    if (new Date(token.expirationTime) < new Date()) return null;
    return token;
}

async function delByAccessToken(accessToken) {
    database.run('DELETE FROM loginTokens WHERE accessToken = ?', accessToken);
}

async function delByOidcGrantId(grantId) {
    database.run('DELETE FROM loginTokens WHERE json_extract(oidcContextJson, \'$.grantId\') = ?', grantId);
}

async function delByUserId(userId) {
    database.run('DELETE FROM loginTokens WHERE userId = ?', userId);
}

export default {
    add,
    getByAccessToken,
    delByAccessToken,
    delByOidcGrantId,
    delByUserId,
};
