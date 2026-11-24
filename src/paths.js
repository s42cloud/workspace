import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// The container keeps all state below /data. S42_DATA_DIR overrides it for local development.
const DATA_ROOT = process.env.S42_DATA_DIR || (process.env.NODE_ENV === 'production' ? '/data' : path.resolve(__dirname, '../.data'));
const HUB_DATA_DIR = path.join(DATA_ROOT, 'hub');

const CODE_DIR = path.resolve(__dirname, '..');
const FRONTEND_DIST = path.join(CODE_DIR, 'frontend', 'dist');

// the OpenID pages are built with the frontend (frontend/oidc_*.html) and rendered with ejs
function uiFile(name) {
    return path.join(FRONTEND_DIST, name);
}

export default {
    DATA_ROOT,
    HUB_DATA_DIR,
    DATABASE_FILE: path.join(HUB_DATA_DIR, 'hub.db'),
    OIDC_STORE_DIR: path.join(HUB_DATA_DIR, 'oidc'),
    SESSIONS_DIR: path.join(HUB_DATA_DIR, 'sessions'),
    APPS_DATA_DIR: path.join(DATA_ROOT, 'apps'),
    LOGS_DIR: path.join(DATA_ROOT, 'logs'),
    CADDY_DATA_DIR: path.join(DATA_ROOT, 'caddy'),
    APPS_CODE_DIR: process.env.S42_APPS_DIR || '/opt/s42/apps',
    SUPERVISOR_SOCKET: process.env.S42_SUPERVISOR_SOCKET || '/run/s42/supervisor.sock',
    CODE_DIR,
    FRONTEND_DIST,
    uiFile,
};
