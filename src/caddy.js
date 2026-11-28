import constants from './constants.js';

// Caddy JSON config for the reverse proxy. Without a domain the workspace answers on port 80 for any host (the server IP).
// With a domain every app gets <subdomain>.<domain> on 443 with a certificate from Let's Encrypt (HTTP-01 challenge,
// which needs the wildcard A record), and port 80 redirects to https. Requests to the IP still reach the workspace, so that the
// setup page can wait there until the certificate of hub.<domain> is ready.

// local development: app id -> Vite port on the host (S42_DEV_VITE_PORTS=chat:5174,...). The app host then goes to
// the Vite dev server, which proxies /api, /auth and its WebSockets to the app process.
function devVitePorts() {
    const ports = new Map();
    for (const entry of (process.env.S42_DEV_VITE_PORTS || '').split(',')) {
        const [ id, port ] = entry.split(':').map(s => s.trim());
        if (id && Number(port)) ports.set(id, Number(port));
    }
    return ports;
}

function upstream(port, host = '127.0.0.1') {
    return { handler: 'reverse_proxy', upstreams: [ { dial: `${host}:${port}` } ] };
}

function workspaceRoutes() {
    return [
        { match: [ { path: [ '/openid', '/openid/*' ] } ], handle: [ upstream(constants.OIDC_PORT) ] },
        { handle: [ upstream(constants.WORKSPACE_PORT) ] },
    ];
}

// apps: [{ id, subdomain, port, enabled }]
// tls 'internal' issues certificates from the local CA of caddy instead of Let's Encrypt, for testing without public DNS
function build({ domain, acmeEmail, apps, dataDir, tls = 'acme' }) {
    const config = {
        admin: { listen: constants.CADDY_ADMIN_ORIGIN.replace('http://', '') },
        storage: { module: 'file_system', root: dataDir },
        logging: { logs: { default: { level: 'WARN' } } },
        apps: { http: { servers: {} } },
    };

    if (!domain) {
        // a server that only listens on port 80 gets no automatic https
        config.apps.http.servers.http = {
            listen: [ ':80' ],
            routes: workspaceRoutes(),
        };
        return config;
    }

    const workspaceHost = `${constants.HUB_SUBDOMAIN}.${domain}`;
    const enabledApps = apps.filter(app => app.enabled);
    const hosts = [ workspaceHost, ...enabledApps.map(app => `${app.subdomain}.${domain}`) ];
    const vitePorts = devVitePorts();

    const routes = [
        { match: [ { host: [ workspaceHost ] } ], handle: [ { handler: 'subroute', routes: workspaceRoutes() } ], terminal: true },
        ...enabledApps.map(function (app) {
            const vitePort = vitePorts.get(app.id);
            return { match: [ { host: [ `${app.subdomain}.${domain}` ] } ], handle: [ vitePort ? upstream(vitePort, 'host.docker.internal') : upstream(app.port) ], terminal: true };
        }),
    ];

    config.apps.http.servers.https = {
        listen: [ ':443' ],
        routes,
        automatic_https: { disable_redirects: true },
    };

    // the ACME HTTP-01 challenge is answered by caddy itself before these routes
    config.apps.http.servers.http = {
        listen: [ ':80' ],
        routes: [
            {
                match: [ { host: hosts } ],
                handle: [ { handler: 'static_response', status_code: 308, headers: { Location: [ 'https://{http.request.host}{http.request.uri}' ] } } ],
                terminal: true,
            },
            // any other host (the server IP): the workspace, which redirects to https://hub.<domain> except for the setup status
            { handle: [ upstream(constants.WORKSPACE_PORT) ] },
        ],
    };

    const issuer = tls === 'internal' ? { module: 'internal' } : { module: 'acme' };
    if (acmeEmail && tls !== 'internal') issuer.email = acmeEmail;
    config.apps.tls = { automation: { policies: [ { subjects: hosts, issuers: [ issuer ] } ] } };
    // the processes in here trust the local CA through NODE_EXTRA_CA_CERTS, the system store stays as it is
    if (tls === 'internal') config.apps.pki = { certificate_authorities: { local: { install_trust: false } } };

    return config;
}

export default {
    build,
};
