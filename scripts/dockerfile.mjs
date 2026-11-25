#!/usr/bin/env node

// Reads what an app's own Dockerfile sets up, so the workspace image follows it instead of a copy here.
//   dockerfile.mjs <Dockerfile> packages     apt packages of all `apt-get install` commands, one per line
//   dockerfile.mjs <Dockerfile> args         ARG defaults as NAME=value, one per line

import fs from 'node:fs';

const [ file, command ] = process.argv.slice(2);
if (!file || ![ 'packages', 'args' ].includes(command)) {
    console.error('usage: dockerfile.mjs <Dockerfile> packages|args');
    process.exit(1);
}

// instructions with their continuation lines joined, comments dropped
const instructions = fs.readFileSync(file, 'utf8')
    .split('\n')
    .filter(line => !line.trim().startsWith('#'))
    .join('\n')
    .replace(/\\\n/g, ' ')
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean);

if (command === 'args') {
    for (const line of instructions) {
        const match = line.match(/^ARG\s+([A-Za-z_][A-Za-z0-9_]*)=(\S*)/);
        if (match) console.log(`${match[1]}=${match[2].replace(/^(['"])(.*)\1$/, '$2')}`);
    }
} else {
    const packages = new Set();
    for (const line of instructions) {
        if (!line.startsWith('RUN ')) continue;
        // every shell command of the RUN, then the words after `apt-get install` that are not options
        for (const part of line.slice(4).split(/&&|;|\|\|/)) {
            const words = part.trim().split(/\s+/);
            const index = words.findIndex((word, i) => /(^|\/)apt(-get)?$/.test(word) && words[i + 1] === 'install');
            if (index === -1) continue;
            for (const word of words.slice(index + 2)) {
                if (!word.startsWith('-') && /^[a-z0-9][a-z0-9.+:=~-]*$/.test(word)) packages.add(word);
            }
        }
    }
    for (const name of packages) console.log(name);
}
