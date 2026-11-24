import assert from 'node:assert';
import crypto from 'node:crypto';
import dashboard from '../dashboard.js';
import { discovery, issuer, keys } from './provider.js';
import groups from '../groups.js';
import safe from '@cloudron/safetydance';
import users from '../users.js';
import util from './util.js';

// User claims and the id token. https://openid.net/specs/openid-connect-core-1_0.html#StandardClaims

// all claims of a user or null if the user does not exist
async function getAll(username) {
    assert.strictEqual(typeof username, 'string');

    const [error, user] = await safe(users.getByUsername(username));
    if (error || !user) return null;

    const [groupsError, allGroups] = await safe(groups.listWithMembers());
    if (groupsError) throw groupsError;

    const displayName = user.displayName || user.username || ''; // displayName can be empty and username can be null
    const { firstName, lastName, middleName } = users.parseDisplayName(displayName);

    const { fqdn: dashboardFqdn } = await dashboard.getLocation();

    return {
        sub: user.username, // it is essential to always return a sub claim
        email: user.email,
        email_verified: true,
        family_name: lastName,
        middle_name: middleName,
        given_name: firstName,
        locale: 'en-US',
        name: user.displayName,
        picture: `https://${dashboardFqdn}/api/v1/profile/avatar/${user.id}`, // we always store as png
        preferred_username: user.username,
        groups: allGroups.filter(function (g) { return g.userIds.indexOf(user.id) !== -1; }).map(function (g) { return `${g.name}`; }),
    };
}

// sub and the claims of the given scopes, in the order of discovery.SCOPE_CLAIMS. null if the user does not exist
async function forScope(username, scope) {
    assert.strictEqual(typeof username, 'string');
    assert.strictEqual(typeof scope, 'string');

    const all = await getAll(username);
    if (!all) return null;

    const scopes = new Set(scope.split(' '));
    const result = { sub: all.sub };
    for (const [ name, scopeClaims ] of Object.entries(discovery.SCOPE_CLAIMS)) {
        if (!scopes.has(name)) continue;
        for (const claim of scopeClaims) {
            if (all[claim] !== undefined) result[claim] = all[claim];
        }
    }

    return result;
}

// c_hash. the left half of the hash that goes with the signing algorithm. https://openid.net/specs/openid-connect-core-1_0.html#HybridIDToken
function tokenHash(value, alg) {
    const digest = crypto.createHash(alg === 'EdDSA' ? 'sha512' : 'sha256').update(value).digest();
    return digest.subarray(0, digest.length / 2).toString('base64url');
}

// returns the signed id token or null if the user does not exist. https://openid.net/specs/openid-connect-core-1_0.html#IDToken
async function issueIdToken({ client, accountId, scope, nonce, authTime, code }) {
    assert.strictEqual(typeof client, 'object');
    assert.strictEqual(typeof accountId, 'string');
    assert.strictEqual(typeof scope, 'string');

    const userClaims = await forScope(accountId, scope);
    if (!userClaims) return null;

    const now = util.epochTime();
    const alg = client.idTokenSignedResponseAlg;
    const payload = { ...userClaims };
    if (nonce !== undefined) payload.nonce = nonce;
    if (authTime !== undefined) payload.auth_time = authTime;
    if (code !== undefined) payload.c_hash = tokenHash(code, alg);
    Object.assign(payload, { aud: client.id, exp: now + util.TTL.IdToken, iat: now, iss: issuer.get() });

    return await keys.sign(payload, { alg });
}

const claims = {
    getAll,
    forScope,
};

const idtoken = {
    issue: issueIdToken,
};

export { claims, idtoken };
