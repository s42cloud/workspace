/* global describe, it, before, after */

import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';

import superagent from '@cloudron/superagent';

let server;
let BASE;

before(async function () {
    const { app } = await import('../src/server.js');
    server = app.listen(0);
    BASE = `http://localhost:${server.address().port}`;
});

after(function (done) {
    server.close(done);
});

describe('Healthcheck', function () {
    it('GET /api/healthcheck returns ok', async function () {
        const res = await superagent.get(`${BASE}/api/healthcheck`);
        assert.equal(res.status, 200);
        assert.equal(res.body.status, 'ok');
    });
});

describe('Setup', function () {
    it('GET /api/setup is not configured without a Cloudron API', async function () {
        const res = await superagent.get(`${BASE}/api/setup`);
        assert.equal(res.status, 200);
        assert.equal(res.body.configured, false);
    });

    it('POST /api/setup requires the admin fields', async function () {
        const res = await superagent.post(`${BASE}/api/setup`).send({}).ok(() => true);
        assert.equal(res.status, 400);
    });

    it('POST /api/setup fails when the Cloudron API is not configured', async function () {
        const res = await superagent.post(`${BASE}/api/setup`).send({
            username: 'admin',
            password: 'secret123',
            email: 'admin@example.com',
            apps: []
        }).ok(() => true);
        assert.equal(res.status, 400);
    });
});

describe('Config', function () {
    it('GET /api/config returns the login provider', async function () {
        const res = await superagent.get(`${BASE}/api/config`);
        assert.equal(res.status, 200);
        assert.equal(res.body.oidcProviderName, 'OpenID');
        assert.equal(res.body.dashboardUrl, '');
    });
});

describe('Profile', function () {
    it('GET /api/me returns the test user', async function () {
        const res = await superagent.get(`${BASE}/api/me`);
        assert.equal(res.status, 200);
        assert.equal(res.body.user.username, 'testuser@test.com');
        assert.equal(res.body.user.email, 'testuser@test.com');
        assert.equal(res.body.user.displayName, 'Test User');
        assert.equal(res.body.user.fallbackEmail, '');
        assert.equal(res.body.user.totpEnabled, false);
        assert.equal(res.body.user.hasPasskey, false);
        assert.equal(res.body.user.isLdapUser, false);
    });

    it('POST /api/me/displayName fails when the Cloudron API is not configured', async function () {
        const res = await superagent.post(`${BASE}/api/me/displayName`).send({ displayName: 'Ada' }).ok(() => true);
        assert.equal(res.status, 400);
    });

    it('POST /api/me/password requires both passwords', async function () {
        let res = await superagent.post(`${BASE}/api/me/password`).send({}).ok(() => true);
        assert.equal(res.status, 400);

        res = await superagent.post(`${BASE}/api/me/password`).send({ password: 'secret' }).ok(() => true);
        assert.equal(res.status, 400);
    });

    it('POST /api/me/fallbackEmail requires the password', async function () {
        const res = await superagent.post(`${BASE}/api/me/fallbackEmail`).send({ fallbackEmail: 'recovery@test.com' }).ok(() => true);
        assert.equal(res.status, 400);
    });

    it('POST /api/me/totp/enable requires a token', async function () {
        const res = await superagent.post(`${BASE}/api/me/totp/enable`).send({}).ok(() => true);
        assert.equal(res.status, 400);
    });

    it('POST /api/me/appPasswords validates the request', async function () {
        let res = await superagent.post(`${BASE}/api/me/appPasswords`).send({ identifiers: [ 'webadmin' ] }).ok(() => true);
        assert.equal(res.status, 400);

        res = await superagent.post(`${BASE}/api/me/appPasswords`).send({ name: 'Test', identifiers: 'webadmin' }).ok(() => true);
        assert.equal(res.status, 400);
    });

    it('GET /api/me/sessions fails when the Cloudron API is not configured', async function () {
        const res = await superagent.get(`${BASE}/api/me/sessions`).ok(() => true);
        assert.equal(res.status, 400);
    });
});

describe('Apps', function () {
    it('GET /api/apps returns an empty list in test mode', async function () {
        const res = await superagent.get(`${BASE}/api/apps`);
        assert.equal(res.status, 200);
        assert.deepEqual(res.body, { apps: [] });
    });
});
