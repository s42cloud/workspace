import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// The container keeps all state below /data. S42_DATA_DIR overrides it for local development.
const DATA_ROOT = process.env.S42_DATA_DIR || (process.env.NODE_ENV === 'production' ? '/data' : path.resolve(__dirname, '../.data'));
const WORKSPACE_DATA_DIR = path.join(DATA_ROOT, 'workspace');

const CODE_DIR = path.resolve(__dirname, '..');
const FRONTEND_DIST = path.join(CODE_DIR, 'frontend', 'dist');

// the OpenID pages are built with the frontend (frontend/oidc_*.html) and rendered with ejs
function uiFile(name) {
    return path.join(FRONTEND_DIST, name);
}

export default {
    DATA_ROOT,
    WORKSPACE_DATA_DIR,
    OIDC_STORE_DIR: path.join(WORKSPACE_DATA_DIR, 'oidc'),
    SESSIONS_DIR: path.join(WORKSPACE_DATA_DIR, 'sessions'),
    APPS_DATA_DIR: path.join(DATA_ROOT, 'apps'),
    LOGS_DIR: path.join(DATA_ROOT, 'logs'),
    CADDY_DATA_DIR: path.join(DATA_ROOT, 'caddy'),
    MAIL_CONFIG_DIR: process.env.S42_MAIL_CONFIG_DIR || path.join(DATA_ROOT, 'mail-config'), // /etc/mail of the mail server
    APPS_CODE_DIR: process.env.S42_APPS_DIR || '/opt/s42/apps',
    SUPERVISOR_SOCKET: process.env.S42_SUPERVISOR_SOCKET || '/run/s42/supervisor.sock',
    CODE_DIR,
    FRONTEND_DIST,
    uiFile,
};
