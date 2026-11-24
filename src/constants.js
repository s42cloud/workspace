// Internal ports. Only the reverse proxy (80 and 443) is published by the container.
export default {
    HUB_PORT: 3000,
    OIDC_PORT: 3001,
    SCIM_PORT: 3002,
    APP_BRIDGE_PORT_BASE: 3100, // one bridge port per app, the port identifies the calling app
    CADDY_ADMIN_ORIGIN: 'http://127.0.0.1:2019',

    HUB_SUBDOMAIN: 'hub',

    USER_SOURCE_LOCAL: '',
    USER_SOURCE_LDAP: 'ldap', // unused, kept for the ported box code

    DEMO: false,
    DEMO_USERNAME: '',

    DEFAULT_TOKEN_EXPIRATION_MSECS: 365 * 24 * 60 * 60 * 1000,
};
