import crypto from 'node:crypto';

// lifetimes in seconds
const TTL = Object.freeze({
    AccessToken: 3600, // 1 hour. API credential issued at login time. expires_in tells the app about this
    AuthorizationCode: 60, // 1 minute. the client exchanges it right away
    IdToken: 3600, // 1 hour. identity token issued at login time
    Grant: 1209600, // 14 days. A record that user allowed an app with scopes. Associated tokens stop working, when grant is gone
    Session: 1209600, // 14 days. iDP login session
    Interaction: 3600, // 1 hour. Login attempt when the user sits on the password form
    DeviceCode: 600, // 10 minutes. Device login flow code validity
    RefreshToken: 1209600, // 14 days. refresh the AccessToken but given only with scope offline_access
});

// resource id of the mail server for token exchange
const MAIL_AUDIENCE = 'urn:cloudron:mail';

const PKCE_FORMAT = /^[\w.\-~]{43,128}$/;

const DEVICE_CODE_GRANT_TYPE = 'urn:ietf:params:oauth:grant-type:device_code';
const TOKEN_EXCHANGE_GRANT_TYPE = 'urn:ietf:params:oauth:grant-type:token-exchange';

function epochTime() {
    return Math.floor(Date.now() / 1000);
}

// ids and opaque tokens. 256 bits as 43 base64url characters
function newId() {
    return crypto.randomBytes(32).toString('base64url');
}

// https://datatracker.ietf.org/doc/html/rfc6749#appendix-A.4 (scope-token)
const SCOPE_SYNTAX = /^[\x21\x23-\x5B\x5D-\x7E]+(?: [\x21\x23-\x5B\x5D-\x7E]+)*$/u;

function isValidScope(scope) {
    return scope === undefined || (typeof scope === 'string' && SCOPE_SYNTAX.test(scope));
}

function htmlSafe(input) {
    return String(input).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export default {
    TTL,
    MAIL_AUDIENCE,
    PKCE_FORMAT,
    DEVICE_CODE_GRANT_TYPE,
    TOKEN_EXCHANGE_GRANT_TYPE,
    epochTime,
    newId,
    isValidScope,
    htmlSafe,
};
