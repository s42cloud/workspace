import util from 'node:util';

const TRACE_ENABLED = !!process.env.TRACE || false;
const LOG_ENABLED = process.env.BOX_ENV !== 'test' || !!process.env.LOG;

function output(namespace, args) {
    const ts = new Date().toISOString();
    const msg = util.format(...args).replace(/\\/g, '\\\\').replace(/\n/g, '\\n');
    process.stdout.write(`${ts} ${namespace}: ${msg}\n`);
}

export default function logger(namespace) {
    return {
        log: LOG_ENABLED ? (...args) => output(namespace, args) : () => {},
        trace: TRACE_ENABLED ? (...args) => output(namespace, args) : () => {},
    };
}
