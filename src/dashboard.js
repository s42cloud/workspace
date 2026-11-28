import constants from './constants.js';
import settings from './settings.js';

// The location of the workspace. With a domain it is hub.<domain>, which is also where the OpenID provider lives.
// Without one the workspace is only reachable by the server IP and the apps are not running.

async function getDomain() {
    return await settings.get(settings.DOMAIN_KEY) || '';
}

// { domain, fqdn } of the workspace. fqdn is empty without a domain
async function getLocation() {
    const domain = await getDomain();
    return { domain, fqdn: domain ? `${constants.HUB_SUBDOMAIN}.${domain}` : '' };
}

async function getOrigin() {
    const { fqdn } = await getLocation();
    return fqdn ? `https://${fqdn}` : '';
}

export default {
    getDomain,
    getLocation,
    getOrigin,
};
