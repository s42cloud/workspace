import * as client from 'openid-client';
import constants from './constants.js';
import dashboard from './dashboard.js';
import { discovery, keys } from './oidc/provider.js';
import oidcClients from './oidcclients.js';

// The workspace signs its users in with the OpenID provider it runs itself, so that the login at hub.<domain> is also the
// single sign-on session for the apps. The provider runs in this process, so the client is built from its metadata
// instead of discovery, and token requests go straight to the provider port instead of out and back through the proxy.

let gConfig = null;
let gIssuer = '';

const SCOPE = 'openid profile email';

async function getConfig() {
    const origin = await dashboard.getOrigin();
    if (!origin) return null;

    const issuer = `${origin}/openid`;
    if (gConfig && gIssuer === issuer) return gConfig;

    const workspaceClient = await oidcClients.ensureWorkspaceClient();
    const config = new client.Configuration(discovery.metadata(issuer, keys.signingAlgorithms()), workspaceClient.id, workspaceClient.secret);

    config[client.customFetch] = function (url, options) {
        const target = new URL(url);
        if (target.origin === origin) {
            target.protocol = 'http:';
            target.host = `127.0.0.1:${constants.OIDC_PORT}`;
        }
        return fetch(target, options);
    };

    gConfig = config;
    gIssuer = issuer;
    return config;
}

// the domain changed, the next login builds the client again
function reset() {
    gConfig = null;
    gIssuer = '';
}

async function authorizationUrl(session) {
    const config = await getConfig();
    if (!config) return null;

    const codeVerifier = client.randomPKCECodeVerifier();
    const state = client.randomState();
    session.oidc = { codeVerifier, state };

    return client.buildAuthorizationUrl(config, {
        redirect_uri: `${await dashboard.getOrigin()}/auth/callback`,
        scope: SCOPE,
        code_challenge: await client.calculatePKCECodeChallenge(codeVerifier),
        code_challenge_method: 'S256',
        state,
    }).href;
}

// returns the id token claims ({ sub (the username), sid, ... })
async function callback(session, originalUrl) {
    const config = await getConfig();
    if (!config) throw new Error('no domain configured');

    const { codeVerifier, state } = session.oidc || {};
    if (!codeVerifier || !state) throw new Error('Invalid session state');
    delete session.oidc;

    const currentUrl = new URL(originalUrl, await dashboard.getOrigin());
    const tokens = await client.authorizationCodeGrant(config, currentUrl, { pkceCodeVerifier: codeVerifier, expectedState: state });

    return tokens.claims();
}

export default {
    authorizationUrl,
    callback,
    reset,
};
