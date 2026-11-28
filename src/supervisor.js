#!/usr/bin/env node

// The process manager of the container, started by tini as root. It runs the reverse proxy (caddy), the workspace and
// the apps, each as its own system user, restarts them when they exit and keeps their logs in /data/logs.
//
// The workspace owns the configuration (domain, enabled apps, their env with OpenID and SCIM secrets) and sends it here
// over a unix socket: PUT /config. This process then writes /etc/hosts, reloads caddy and (re)starts the apps.
// It keeps no state of its own; after a restart of the container the workspace sends the config again.

import caddy from './caddy.js';
import child_process from 'node:child_process';
import constants from './constants.js';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import paths from './paths.js';
import tls from 'node:tls';

const LOG_MAX_BYTES = 10 * 1024 * 1024;
const STOP_TIMEOUT_MS = 10 * 1000;
const BACKOFF_MAX_MS = 60 * 1000;
const STABLE_AFTER_MS = 60 * 1000;
const HOSTS_FILE = '/etc/hosts';
const HOSTS_MARKER = '# s42';
const CADDY_BIN = process.env.S42_CADDY_BIN || '/usr/bin/caddy';
const NODE_BIN = process.execPath;
// S42_TLS=internal: certificates from the local CA of caddy, which every process here trusts. For tests on *.localhost
const TLS_MODE = process.env.S42_TLS === 'internal' ? 'internal' : 'acme';
const LOCAL_CA_FILE = '/run/s42/local-ca.crt';
const MAIL_CERTIFICATE_CHECK_MS = 30 * 1000;
// where the workspace finds the database and the mail server (compose.yaml)
const WORKSPACE_ENV_NAMES = [ 'S42_MYSQL_HOST', 'S42_MYSQL_PORT', 'S42_MYSQL_PASSWORD', 'S42_MAIL_ORIGIN' ];

const gProcesses = new Map(); // name => process record, see createProcess()
let gConfig = { domain: '', acmeEmail: '', mail: null, apps: [] };
let gShuttingDown = false;

function log(...args) {
    console.log(`${new Date().toISOString()} supervisor:`, ...args);
}

// uid and gid of a system user from /etc/passwd
function lookupUser(name) {
    const line = fs.readFileSync('/etc/passwd', 'utf8').split('\n').find(l => l.startsWith(`${name}:`));
    if (!line) throw new Error(`user ${name} does not exist`);
    const [ , , uid, gid ] = line.split(':');
    return { uid: Number(uid), gid: Number(gid) };
}

function rotateLog(file) {
    const stat = fs.statSync(file, { throwIfNoEntry: false });
    if (stat && stat.size > LOG_MAX_BYTES) fs.renameSync(file, `${file}.1`);
}

function pipeOutput(record, stream) {
    let buffered = '';
    stream.on('data', function (chunk) {
        buffered += chunk.toString();
        const lines = buffered.split('\n');
        buffered = lines.pop();
        for (const line of lines) {
            const stamped = `${new Date().toISOString()} ${line}\n`;
            process.stdout.write(`[${record.name}] ${line}\n`);
            record.logStream?.write(stamped);
        }
    });
}

// a process record: { name, spec, child, state, restarts, startedAt, exitCode, backoffMs, timer, wanted }
// spec: { user, command: [ bin, ...args ], cwd, env }
function createProcess(name, spec) {
    return { name, spec, child: null, state: 'stopped', restarts: 0, startedAt: null, exitCode: null, backoffMs: 1000, timer: null, wanted: false, logStream: null };
}

function spawn(record) {
    const { user, command, cwd, env } = record.spec;
    const { uid, gid } = lookupUser(user);

    const logFile = path.join(paths.LOGS_DIR, `${record.name}.log`);
    rotateLog(logFile);
    record.logStream = fs.createWriteStream(logFile, { flags: 'a' });

    log(`starting ${record.name}`);
    const child = child_process.spawn(command[0], command.slice(1), { cwd, env, uid, gid, stdio: [ 'ignore', 'pipe', 'pipe' ] });

    record.child = child;
    record.state = 'running';
    record.startedAt = Date.now();
    record.exitCode = null;

    pipeOutput(record, child.stdout);
    pipeOutput(record, child.stderr);

    child.on('error', function (error) {
        log(`${record.name} failed to start: ${error.message}`);
    });

    child.on('exit', function (code, signal) {
        record.child = null;
        record.exitCode = code ?? signal;
        record.logStream?.end();
        record.logStream = null;
        log(`${record.name} exited with ${code ?? signal}`);

        if (!record.wanted || gShuttingDown) {
            record.state = 'stopped';
            return;
        }

        // restart with exponential backoff. a process that ran for a while starts over at 1s
        if (Date.now() - record.startedAt > STABLE_AFTER_MS) record.backoffMs = 1000;
        record.state = 'backoff';
        record.restarts++;
        record.timer = setTimeout(function () {
            record.timer = null;
            if (record.wanted) spawn(record);
        }, record.backoffMs);
        record.backoffMs = Math.min(record.backoffMs * 2, BACKOFF_MAX_MS);
    });
}

function start(name, spec) {
    let record = gProcesses.get(name);
    if (!record) {
        record = createProcess(name, spec);
        gProcesses.set(name, record);
    }
    record.spec = spec;
    record.wanted = true;
    record.backoffMs = 1000;
    if (!record.child && !record.timer) spawn(record);
}

function stop(name) {
    const record = gProcesses.get(name);
    if (!record) return Promise.resolve();

    record.wanted = false;
    if (record.timer) {
        clearTimeout(record.timer);
        record.timer = null;
        record.state = 'stopped';
    }
    if (!record.child) return Promise.resolve();

    return new Promise(function (resolve) {
        const child = record.child;
        const killTimer = setTimeout(() => child.kill('SIGKILL'), STOP_TIMEOUT_MS);
        child.once('exit', function () {
            clearTimeout(killTimer);
            resolve();
        });
        record.state = 'stopping';
        child.kill('SIGTERM');
    });
}

async function restart(name) {
    const record = gProcesses.get(name);
    if (!record) return;
    const spec = record.spec;
    await stop(name);
    start(name, spec);
}

function baseEnv() {
    const env = { PATH: process.env.PATH, LANG: 'C.UTF-8', NODE_ENV: 'production', TZ: process.env.TZ || 'UTC' };
    if (TLS_MODE === 'internal') env.NODE_EXTRA_CA_CERTS = LOCAL_CA_FILE;
    return env;
}

// the root certificate of the local CA, readable for everyone. caddy creates it when it loads a config with a domain
async function exportLocalCa() {
    const root = path.join(paths.CADDY_DATA_DIR, 'pki', 'authorities', 'local', 'root.crt');
    for (let attempt = 0; attempt < 20 && !fs.existsSync(root); attempt++) await new Promise(resolve => setTimeout(resolve, 250));
    if (!fs.existsSync(root)) return log('local CA root certificate not found');
    fs.copyFileSync(root, LOCAL_CA_FILE);
    fs.chmodSync(LOCAL_CA_FILE, 0o644);
}

// the apps reach each other and the OpenID provider by their public names. these resolve to the proxy in here,
// so that it works without hairpin NAT and before the DNS records exist
function writeHosts(domain, apps) {
    const original = fs.readFileSync(HOSTS_FILE, 'utf8').split('\n').filter(line => !line.endsWith(HOSTS_MARKER)).join('\n').trimEnd();
    const names = domain ? [ `${constants.HUB_SUBDOMAIN}.${domain}`, ...apps.map(app => `${app.subdomain}.${domain}`) ] : [];
    const entries = names.map(name => `127.0.0.1 ${name} ${HOSTS_MARKER}`);

    // /etc/hosts is bind mounted by docker, so it is rewritten in place instead of renamed over
    fs.writeFileSync(HOSTS_FILE, [ original, ...entries ].join('\n') + '\n');
}

// POST to the caddy admin api. node's fetch sends Sec-Fetch-Mode, which makes caddy check the origin and refuse
function caddyLoad(config) {
    const body = JSON.stringify(config);
    const { hostname, port } = new URL(constants.CADDY_ADMIN_ORIGIN);

    return new Promise(function (resolve, reject) {
        const req = http.request({ hostname, port, method: 'POST', path: '/load', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, function (res) {
            let text = '';
            res.on('data', chunk => { text += chunk; });
            res.on('end', () => res.statusCode === 200 ? resolve() : reject(new Error(`caddy answered ${res.statusCode}: ${text}`)));
        });
        req.on('error', reject);
        req.end(body);
    });
}

async function loadCaddyConfig() {
    const config = caddy.build({ ...gConfig, dataDir: paths.CADDY_DATA_DIR, tls: TLS_MODE });

    for (let attempt = 0; attempt < 20; attempt++) {
        try {
            return await caddyLoad(config);
        } catch (error) {
            if (attempt === 19) throw error;
            await new Promise(resolve => setTimeout(resolve, 500));
        }
    }
}

// returns true if the content changed. the rename keeps readers from seeing half a file
function writeIfChanged(file, content, mode) {
    if (fs.existsSync(file) && fs.readFileSync(file).equals(Buffer.from(content))) return false;
    fs.writeFileSync(`${file}.tmp`, content, { mode });
    fs.chmodSync(`${file}.tmp`, mode);
    fs.renameSync(`${file}.tmp`, file);
    return true;
}

// the newest certificate of host in the storage of caddy, of any issuer
function findCertificate(host) {
    const root = path.join(paths.CADDY_DATA_DIR, 'certificates');
    let found = null;
    for (const issuer of fs.existsSync(root) ? fs.readdirSync(root) : []) {
        const cert = path.join(root, issuer, host, `${host}.crt`);
        const key = path.join(root, issuer, host, `${host}.key`);
        if (!fs.existsSync(cert) || !fs.existsSync(key)) continue;
        const mtimeMs = fs.statSync(cert).mtimeMs;
        if (!found || mtimeMs > found.mtimeMs) found = { cert, key, mtimeMs };
    }
    return found;
}

// the mail server is hub.<domain> and uses its certificate. it waits for tls_cert.pem at its first start and only
// reads the files when it starts, so a renewed certificate needs a restart of the mail container
function syncMailCertificate() {
    if (!gConfig.domain || !gConfig.mail) return;

    const found = findCertificate(`${constants.HUB_SUBDOMAIN}.${gConfig.domain}`);
    if (!found) return;

    const certFile = path.join(paths.MAIL_CONFIG_DIR, 'tls_cert.pem');
    const hadCertificate = fs.existsSync(certFile);
    // the mail server reads the key as another user
    const keyChanged = writeIfChanged(path.join(paths.MAIL_CONFIG_DIR, 'tls_key.pem'), fs.readFileSync(found.key), 0o644);
    const certChanged = writeIfChanged(certFile, fs.readFileSync(found.cert), 0o644);
    if (!keyChanged && !certChanged) return;

    if (hadCertificate) log('mail server certificate updated, restart the mail container to load it');
    else log('mail server certificate written');
}

// /etc/mail of the mail server: the tokens it starts with, the DH parameters (RFC 7919 ffdhe2048) and the certificate
function writeMailConfig(config) {
    if (!config.mail) return;

    writeIfChanged(path.join(paths.MAIL_CONFIG_DIR, 'dhparams.pem'), fs.readFileSync(path.join(paths.CODE_DIR, 'src', 'ffdhe2048.pem')), 0o644);
    writeIfChanged(path.join(paths.MAIL_CONFIG_DIR, 'env'), `CLOUDRON_MAIL_TOKEN=${config.mail.token}\nCLOUDRON_RELAY_TOKEN=${config.mail.relayToken}\n`, 0o600);
    syncMailCertificate();
}

function ensureDir(dir, user) {
    fs.mkdirSync(dir, { recursive: true });
    if (user) {
        const { uid, gid } = lookupUser(user);
        fs.chownSync(dir, uid, gid);
    }
}

function appUser(appId) {
    return `s42-${appId}`;
}

// app: { id, enabled, command, env, dataDirs }
function appSpec(app) {
    const codeDir = path.join(paths.APPS_CODE_DIR, app.id);
    const dataDir = path.join(paths.APPS_DATA_DIR, app.id);

    ensureDir(dataDir, appUser(app.id));
    for (const sub of app.dataDirs || []) ensureDir(path.join(dataDir, sub), appUser(app.id));

    const command = app.command[0] === 'node' ? [ NODE_BIN, ...app.command.slice(1) ] : app.command;
    return { user: appUser(app.id), command, cwd: codeDir, env: { ...baseEnv(), HOME: dataDir, ...app.env } };
}

async function applyConfig(config) {
    const previous = gConfig;
    gConfig = config;

    writeHosts(config.domain, config.apps.filter(app => app.enabled));
    await loadCaddyConfig();
    if (TLS_MODE === 'internal' && config.domain) await exportLocalCa();
    writeMailConfig(config);

    for (const app of config.apps) {
        const name = `app-${app.id}`;
        const before = previous.apps.find(a => a.id === app.id);

        if (!app.enabled || !config.domain) {
            await stop(name);
            continue;
        }

        const spec = appSpec(app);
        const changed = !before || JSON.stringify(before) !== JSON.stringify(app);
        if (changed && gProcesses.get(name)?.child) {
            await stop(name);
        }
        start(name, spec);
    }
}

// true if the proxy serves a certificate for host that this container trusts
function checkCertificate(host) {
    return new Promise(function (resolve) {
        const ca = TLS_MODE === 'internal' && fs.existsSync(LOCAL_CA_FILE) ? [ fs.readFileSync(LOCAL_CA_FILE) ] : undefined;
        const socket = tls.connect({ host: '127.0.0.1', port: 443, servername: host, timeout: 3000, ca }, function () {
            const cert = socket.getPeerCertificate();
            socket.end();
            resolve({ host, valid: socket.authorized, validTo: cert?.valid_to || null, error: socket.authorized ? null : String(socket.authorizationError) });
        });
        socket.on('error', error => resolve({ host, valid: false, validTo: null, error: error.message }));
        socket.on('timeout', function () {
            socket.destroy();
            resolve({ host, valid: false, validTo: null, error: 'timeout' });
        });
    });
}

function status() {
    return [ ...gProcesses.values() ].map(function (record) {
        return { name: record.name, state: record.state, pid: record.child?.pid || null, restarts: record.restarts, startedAt: record.startedAt, exitCode: record.exitCode };
    });
}

function tailLog(name, lines) {
    const file = path.join(paths.LOGS_DIR, `${name}.log`);
    if (!fs.existsSync(file)) return '';

    const stat = fs.statSync(file);
    const size = Math.min(stat.size, 1024 * 1024);
    const buffer = Buffer.alloc(size);
    const fd = fs.openSync(file, 'r');
    fs.readSync(fd, buffer, 0, size, stat.size - size);
    fs.closeSync(fd);

    return buffer.toString('utf8').split('\n').slice(-lines - 1).join('\n');
}

function readBody(req) {
    return new Promise(function (resolve, reject) {
        let body = '';
        req.on('data', chunk => { body += chunk; if (body.length > 1024 * 1024) req.destroy(); });
        req.on('end', () => resolve(body));
        req.on('error', reject);
    });
}

function send(res, status, body) {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
}

async function handleControl(req, res) {
    const url = new URL(req.url, 'http://localhost');

    try {
        if (req.method === 'PUT' && url.pathname === '/config') {
            await applyConfig(JSON.parse(await readBody(req)));
            return send(res, 200, { ok: true });
        }
        if (req.method === 'GET' && url.pathname === '/status') {
            return send(res, 200, { processes: status() });
        }
        if (req.method === 'GET' && url.pathname === '/certificates') {
            if (!gConfig.domain) return send(res, 200, { certificates: [] });
            const hosts = [ `${constants.HUB_SUBDOMAIN}.${gConfig.domain}`, ...gConfig.apps.filter(a => a.enabled).map(a => `${a.subdomain}.${gConfig.domain}`) ];
            return send(res, 200, { certificates: await Promise.all(hosts.map(checkCertificate)) });
        }
        const logsMatch = url.pathname.match(/^\/logs\/([a-z0-9-]+)$/);
        if (req.method === 'GET' && logsMatch) {
            const lines = Math.min(Number(url.searchParams.get('lines')) || 200, 5000);
            return send(res, 200, { name: logsMatch[1], lines: tailLog(logsMatch[1], lines) });
        }
        const restartMatch = url.pathname.match(/^\/processes\/([a-z0-9-]+)\/restart$/);
        if (req.method === 'POST' && restartMatch) {
            if (!gProcesses.has(restartMatch[1])) return send(res, 404, { message: 'no such process' });
            await restart(restartMatch[1]);
            return send(res, 200, { ok: true });
        }
        send(res, 404, { message: 'not found' });
    } catch (error) {
        log('control request failed:', error);
        send(res, 500, { message: error.message });
    }
}

async function startControlServer() {
    const socketPath = paths.SUPERVISOR_SOCKET;
    fs.mkdirSync(path.dirname(socketPath), { recursive: true });
    fs.rmSync(socketPath, { force: true });

    const server = http.createServer(handleControl);
    await new Promise(resolve => server.listen(socketPath, resolve));

    // only the workspace may talk to the supervisor
    const { gid } = lookupUser('s42-workspace');
    fs.chownSync(socketPath, 0, gid);
    fs.chmodSync(socketPath, 0o660);
}

async function shutdown(signal) {
    if (gShuttingDown) return;
    gShuttingDown = true;
    log(`received ${signal}, stopping`);

    const appNames = [ ...gProcesses.keys() ].filter(name => name.startsWith('app-'));
    await Promise.all(appNames.map(stop));
    await stop('workspace');
    await stop('caddy');
    process.exit(0);
}

async function main() {
    for (const dir of [ paths.LOGS_DIR, paths.APPS_DATA_DIR, paths.MAIL_CONFIG_DIR ]) ensureDir(dir);
    ensureDir(paths.WORKSPACE_DATA_DIR, 's42-workspace');
    ensureDir(paths.CADDY_DATA_DIR, 's42-caddy');

    await startControlServer();

    start('caddy', {
        user: 's42-caddy',
        command: [ CADDY_BIN, 'run' ],
        cwd: paths.CADDY_DATA_DIR,
        env: { ...baseEnv(), HOME: paths.CADDY_DATA_DIR, XDG_DATA_HOME: paths.CADDY_DATA_DIR, XDG_CONFIG_HOME: path.join(paths.CADDY_DATA_DIR, 'config') },
    });

    // ip mode until the workspace sends its config
    await loadCaddyConfig();

    start('workspace', {
        user: 's42-workspace',
        command: [ NODE_BIN, path.join(paths.CODE_DIR, 'src', 'server.js') ],
        cwd: paths.CODE_DIR,
        env: {
            ...baseEnv(),
            ...Object.fromEntries(WORKSPACE_ENV_NAMES.filter(name => process.env[name]).map(name => [ name, process.env[name] ])),
            HOME: paths.WORKSPACE_DATA_DIR,
            S42_DATA_DIR: paths.DATA_ROOT,
            S42_APPS_DIR: paths.APPS_CODE_DIR,
            S42_SUPERVISOR_SOCKET: paths.SUPERVISOR_SOCKET,
        },
    });

    setInterval(function () {
        try {
            syncMailCertificate();
        } catch (error) {
            log('mail server certificate:', error.message);
        }
    }, MAIL_CERTIFICATE_CHECK_MS);

    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch(function (error) {
    log('fatal:', error);
    process.exit(1);
});
