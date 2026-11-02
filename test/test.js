/* global it, describe, before, after, afterEach */

import { cloudronCli, setupBrowser, takeScreenshot, teardownBrowser } from '@cloudron/charlie';

describe('Application life cycle test', function () {
    before(setupBrowser);
    after(teardownBrowser);

    afterEach(async function () {
        await takeScreenshot(this.currentTest);
    });

    async function login() {
    }

    async function logout() {
    }

    it('install app', cloudronCli.install);
    it('can login', login);
    it('can logout', logout);

    it('can restart app', cloudronCli.restart);

    it('can login', login);
    it('can logout', logout);

    it('backup app', cloudronCli.createBackup);
    it('restore app', cloudronCli.restoreFromLatestBackup);

    it('can login', login);
    it('can logout', logout);

    it('move to different location', cloudronCli.changeLocation);

    it('can login', login);
    it('can logout', logout);

    it('uninstall app', cloudronCli.uninstall);

//    it('install app for update', cloudronCli.appstoreInstall);
//
//    it('can login', login);
//    it('can logout', logout);
//
//    it('can update', cloudronCli.update);
//
//    it('can login', login);
//    it('can logout', logout);
//
//    it('uninstall app', cloudronCli.uninstall);
});
