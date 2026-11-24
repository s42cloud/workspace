// The apps that ship in the image. The Dockerfile builds each from a release tarball into /opt/s42/apps/<id>.
// Every app runs as its own system user (s42-<id>), listens on its port on 127.0.0.1 and keeps its state in
// /data/apps/<id>, which the app sees as APP_DATA_DIR. The reverse proxy serves it on <subdomain>.<domain>.
//
// The env of an app is the Cloudron addon env (oidc, scim, app bridge) plus what its start.sh used to export.

const CATALOG = [
    {
        id: 'chat',
        title: 'Chat',
        manifestId: 'io.cloudron.chat',
        subdomain: 'chat',
        port: 4001,
        loginRedirectUri: '/auth/callback,/api/v1/mobile/callback,io.cloudron.chat://auth/callback',
        command: [ 'node', 'src/server.js' ],
        env: ({ dataDir }) => ({ CHAT_DB_PATH: `${dataDir}/chat.db` }),
    },
    {
        id: 'collab',
        title: 'Collab',
        manifestId: 'io.cloudron.collab',
        subdomain: 'collab',
        port: 4002,
        loginRedirectUri: '/auth/callback',
        command: [ 'node', 'src/server.js' ],
        env: ({ dataDir }) => ({ COLLAB_DB_PATH: `${dataDir}/collab.db`, COLLAB_UPLOADS_DIR: `${dataDir}/uploads` }),
    },
    {
        id: 'cubby',
        title: 'Drive',
        manifestId: 'io.cloudron.cubby',
        subdomain: 'drive',
        port: 4003,
        loginRedirectUri: '/auth/callback',
        publicClientLoginRedirectUri: 'io.cloudron.cubby://auth/callback',
        command: [ 'node', 'app.js' ],
        dataDirs: [ 'data', 'groups', 'thumbnails', 'sessions', '.recoll', '.uploads' ],
        env: ({ env }) => ({
            APP_ORIGIN: env.CLOUDRON_APP_ORIGIN,
            OIDC_ISSUER_BASE_URL: env.CLOUDRON_OIDC_ISSUER,
            OIDC_CLIENT_ID: env.CLOUDRON_OIDC_CLIENT_ID,
            OIDC_CLIENT_SECRET: env.CLOUDRON_OIDC_CLIENT_SECRET,
            MAIL_FROM_DISPLAY_NAME: 'Drive',
            DEBUG: 'cubby:*',
        }),
    },
    {
        id: 'contacts',
        title: 'Contacts',
        manifestId: 'io.cloudron.contacts',
        subdomain: 'contacts',
        port: 4004,
        loginRedirectUri: '/auth/callback',
        command: [ 'node', 'src/server.js' ],
        env: ({ dataDir }) => ({ CONTACTS_DB_PATH: `${dataDir}/contacts.db` }),
    },
    {
        id: 'calendar',
        title: 'Calendar',
        manifestId: 'io.cloudron.calendar',
        subdomain: 'calendar',
        port: 4005,
        loginRedirectUri: '/auth/callback',
        command: [ 'node', 'src/server.js' ],
        env: ({ dataDir, domain }) => ({ CALENDAR_DB_PATH: `${dataDir}/calendar.db`, CONTACTS_ORIGIN: `https://contacts.${domain}` }),
    },
];

function list() {
    return CATALOG;
}

function get(id) {
    return CATALOG.find(entry => entry.id === id) || null;
}

export default {
    list,
    get,
};
