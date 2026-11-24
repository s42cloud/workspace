import fs from 'node:fs';
import http from 'node:http';
import paths from './paths.js';

// Client of the control socket of supervisor.js. In local development there is no supervisor, then isAvailable() is false.

function isAvailable() {
    return fs.existsSync(paths.SUPERVISOR_SOCKET);
}

function request(method, path, body) {
    return new Promise(function (resolve, reject) {
        const data = body === undefined ? null : JSON.stringify(body);
        const req = http.request({ socketPath: paths.SUPERVISOR_SOCKET, method, path, headers: data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {} }, function (res) {
            let text = '';
            res.on('data', chunk => { text += chunk; });
            res.on('end', function () {
                const parsed = text ? JSON.parse(text) : {};
                if (res.statusCode >= 400) {
                    const error = new Error(parsed.message || `supervisor answered ${res.statusCode}`);
                    error.status = res.statusCode;
                    return reject(error);
                }
                resolve(parsed);
            });
        });
        req.on('error', reject);
        req.setTimeout(120 * 1000, () => req.destroy(new Error('supervisor request timed out')));
        if (data) req.write(data);
        req.end();
    });
}

async function setConfig(config) {
    return await request('PUT', '/config', config);
}

async function getStatus() {
    return (await request('GET', '/status')).processes;
}

async function getCertificates() {
    return (await request('GET', '/certificates')).certificates;
}

async function getLogs(name, lines) {
    return (await request('GET', `/logs/${encodeURIComponent(name)}?lines=${lines}`)).lines;
}

async function restartProcess(name) {
    await request('POST', `/processes/${encodeURIComponent(name)}/restart`);
}

export default {
    isAvailable,
    setConfig,
    getStatus,
    getCertificates,
    getLogs,
    restartProcess,
};
