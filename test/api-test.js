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
    });

    it('POST /api/me/displayName fails when the Cloudron API is not configured', async function () {
        const res = await superagent.post(`${BASE}/api/me/displayName`).send({ displayName: 'Ada' }).ok(() => true);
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
