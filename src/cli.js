#!/usr/bin/env node

// Admin commands inside the container: docker exec -it <container> s42 <command>
//   status                         processes and their state
//   logs <name> [n]                last n lines of workspace, caddy or an app id
//   restart <workspace|caddy|id>   restart the workspace, caddy or an app
//   reset-domain                   forget the domain, so the workspace is reachable on http://<server ip> again

import database from './database.js';
import settings from './settings.js';
import supervisor from './supervisorclient.js';

async function main() {
    const [ command, ...args ] = process.argv.slice(2);

    switch (command) {
    case 'status': {
        for (const p of await supervisor.getStatus()) {
            console.log(`${p.name.padEnd(16)} ${p.state.padEnd(10)} pid ${String(p.pid || '-').padEnd(8)} restarts ${p.restarts}`);
        }
        break;
    }
    case 'logs': {
        if (!args[0]) throw new Error('usage: s42 logs <workspace|caddy|app id> [lines]');
        const name = [ 'workspace', 'caddy' ].includes(args[0]) ? args[0] : `app-${args[0]}`;
        console.log(await supervisor.getLogs(name, Number(args[1]) || 200));
        break;
    }
    case 'restart': {
        if (!args[0]) throw new Error('usage: s42 restart <workspace|caddy|app id>');
        const name = [ 'workspace', 'caddy' ].includes(args[0]) ? args[0] : `app-${args[0]}`;
        await supervisor.restartProcess(name);
        console.log(`${args[0]} restarted`);
        break;
    }
    case 'reset-domain': {
        await database.initialize();
        await settings.set(settings.DOMAIN_KEY, null);
        await database.uninitialize();
        await supervisor.restartProcess('workspace'); // the workspace sends the config without domain when it starts
        console.log('Domain removed. The workspace is on http://<server ip> again, the apps are stopped.');
        break;
    }
    default:
        console.log('usage: s42 status | logs <name> [lines] | restart <name> | reset-domain');
        process.exit(command ? 1 : 0);
    }
}

main().catch(function (error) {
    console.error(error.message);
    process.exit(1);
});
