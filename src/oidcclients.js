import BoxError from './boxerror.js';
import crypto from 'node:crypto';
import dashboard from './dashboard.js';
import database from './database.js';

// OpenID clients. Each app gets <appId>-oidc (confidential, may exchange tokens) and maybe <appId>-oidc-public
// for native clients. The workspace signs in with its own client ID_WORKSPACE.

const ID_WORKSPACE = 'workspace'; // the workspace itself, a normal confidential client
const ID_WEBADMIN = 'cid-webadmin'; // unused
const ID_DEVELOPMENT = 'cid-development'; // unused. records.js treats these ids as login token clients
const ID_CLI = 'cid-cli'; // unused

const TOKEN_EXCHANGE_GRANT_TYPE = 'urn:ietf:params:oauth:grant-type:token-exchange';

function redirectNeedsNative(uri) {
    const parsed = URL.parse(uri);
    if (!parsed?.protocol) return false; // a path is prefixed with https later
    return parsed.protocol !== 'http:' && parsed.protocol !== 'https:';
}

function postProcess(row) {
    if (!row) return null;

    const client = { ...row, allowTokenExchange: !!row.allowTokenExchange };
    client.responseTypes = [ 'code' ];
    client.applicationType = client.loginRedirectUri.split(',').map(s => s.trim()).filter(Boolean).some(redirectNeedsNative) ? 'native' : 'web';
    client.grantTypes = [ 'authorization_code', 'refresh_token' ];
    if (client.allowTokenExchange) client.grantTypes.push(TOKEN_EXCHANGE_GRANT_TYPE);
    return client;
}

async function get(id) {
    return postProcess(await database.get('SELECT * FROM oidcClients WHERE id = ?', id));
}

async function list() {
    return (await database.all('SELECT * FROM oidcClients ORDER BY name')).map(postProcess);
}

// creates or updates the client. a confidential client keeps its secret
async function upsert({ id, name, appId = '', loginRedirectUri, tokenEndpointAuthMethod = 'client_secret_basic', allowTokenExchange = false }) {
    const existing = await get(id);
    const secret = tokenEndpointAuthMethod === 'none' ? '' : (existing?.secret || crypto.randomBytes(64).toString('hex'));

    await database.run(`INSERT INTO oidcClients (id, secret, name, appId, loginRedirectUri, tokenEndpointAuthMethod, allowTokenExchange) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE secret = VALUES(secret), name = VALUES(name), appId = VALUES(appId), loginRedirectUri = VALUES(loginRedirectUri),
        tokenEndpointAuthMethod = VALUES(tokenEndpointAuthMethod), allowTokenExchange = VALUES(allowTokenExchange)`,
    id, secret, name, appId, loginRedirectUri, tokenEndpointAuthMethod, allowTokenExchange ? 1 : 0);

    return await get(id);
}

async function del(id) {
    const result = await database.run('DELETE FROM oidcClients WHERE id = ?', id);
    if (result.changes !== 1) throw new BoxError(BoxError.NOT_FOUND, 'client not found');
}

// the client of the workspace itself. its redirect follows the domain
async function ensureWorkspaceClient() {
    const origin = await dashboard.getOrigin();
    return await upsert({ id: ID_WORKSPACE, name: 'Workspace', loginRedirectUri: origin ? `${origin}/auth/callback` : 'http://localhost/auth/callback' });
}

export default {
    get,
    list,
    upsert,
    del,
    ensureWorkspaceClient,
    ID_WORKSPACE,
    ID_WEBADMIN,
    ID_DEVELOPMENT,
    ID_CLI,
};
