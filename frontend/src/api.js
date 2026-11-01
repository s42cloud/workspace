import { fetcher } from '@cloudron/pankow';

async function readErrorMessage(error) {
    if (!error) return '';

    if (typeof error.json === 'function') {
        try {
            const data = await error.json();
            if (data?.message || data?.error) return data.message || data.error;
        } catch (e) {
            // ignore non-json error bodies
        }
    }

    return error.body?.message || error.body?.error || error.message || '';
}

async function request(method, path, body) {
    try {
        let result;
        if (method === 'GET') result = await fetcher.get(path);
        else if (method === 'DELETE') result = await fetcher.del(path, null);
        else result = await fetcher.post(path, body);

        if (result.status < 200 || result.status >= 300) {
            return { ok: false, status: result.status, message: result.body?.message || result.body?.error || '' };
        }

        return { ok: true, status: result.status, body: result.body };
    } catch (error) {
        return { ok: false, status: error.status || 0, message: await readErrorMessage(error) };
    }
}

export function get(path) {
    return request('GET', path);
}

export function post(path, body) {
    return request('POST', path, body);
}

export function del(path) {
    return request('DELETE', path);
}

export { readErrorMessage };
