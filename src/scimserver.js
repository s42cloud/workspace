import addonConfigs from './addonconfigs.js';
import apps from './apps.js';
import assert from 'node:assert';
import constants from './constants.js';
import express from 'express';
import groups from './groups.js';
import http from 'node:http';
import logger from './logger.js';
import middleware from './middleware/index.js';
import safe from '@cloudron/safetydance';
import users from './users.js';
import util from 'node:util';
import { HttpError, HttpSuccess } from '@cloudron/connect-lastmile';

const { trace, log } = logger('scimserver');

let gHttpServer = null;

const SCIM_SCHEMAS = {
    USER: 'urn:ietf:params:scim:schemas:core:2.0:User',
    GROUP: 'urn:ietf:params:scim:schemas:core:2.0:Group',
    LIST_RESPONSE: 'urn:ietf:params:scim:api:messages:2.0:ListResponse',
    SERVICE_PROVIDER_CONFIG: 'urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig',
    RESOURCE_TYPE: 'urn:ietf:params:scim:schemas:core:2.0:ResourceType',
    SCHEMA: 'urn:ietf:params:scim:schemas:core:2.0:Schema',
    ERROR: 'urn:ietf:params:scim:api:messages:2.0:Error'
};

function scimError(status, scimType, detail) {
    return {
        schemas: [SCIM_SCHEMAS.ERROR],
        status: String(status),
        scimType,
        detail
    };
}

async function authenticateApp(req, res, next) {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        res.status(401).json(scimError(401, 'invalidToken', 'Missing or invalid Authorization header'));
        return;
    }

    const token = authHeader.slice(7);
    if (!token) {
        res.status(401).json(scimError(401, 'invalidToken', 'Empty bearer token'));
        return;
    }

    const [error, appId] = await safe(addonConfigs.getAppIdByValue('scim', '%SCIM_TOKEN', token));
    if (error) {
        trace(`authenticateApp: error looking up token: ${error.message}`);
        res.status(500).json(scimError(500, null, 'Internal server error'));
        return;
    }

    if (!appId) {
        res.status(401).json(scimError(401, 'invalidToken', 'Invalid bearer token'));
        return;
    }

    const [appError, scimApp] = await safe(apps.get(appId));
    if (appError || !scimApp) {
        res.status(401).json(scimError(401, 'invalidToken', 'App not found'));
        return;
    }

    req.scimApp = scimApp;
    next();
}

function userToScimResource(user, app, baseUrl, allGroups) {
    const displayName = user.displayName || user.username || '';
    const { firstName, lastName } = users.parseDisplayName(displayName);

    return {
        schemas: [SCIM_SCHEMAS.USER],
        id: user.id,
        externalId: user.id,
        userName: user.username || '',
        name: {
            formatted: displayName,
            familyName: lastName,
            givenName: firstName
        },
        displayName: displayName,
        emails: user.email ? [{ value: user.email, primary: true }] : [],
        active: user.active,
        external: !!user.external,
        roles: apps.isOperator(app, user) ? [{ value: 'admin', display: 'Administrator' }] : [],
        groups: allGroups.filter(function (g) { return g.userIds.includes(user.id); }).map(function (g) { return { value: g.id, $ref: `${baseUrl}/Groups/${g.id}`, display: g.name }; }),
        meta: {
            resourceType: 'User',
            location: `${baseUrl}/Users/${user.id}`
        }
    };
}

function groupToScimResource(group, baseUrl, existingUserIds) {
    assert.strictEqual(typeof group, 'object');
    assert(existingUserIds instanceof Set);

    return {
        schemas: [SCIM_SCHEMAS.GROUP],
        id: group.id,
        externalId: group.id,
        displayName: group.name,
        members: group.userIds.filter(function (userId) { return existingUserIds.has(userId); })
            .map(function (userId) { return { value: userId, $ref: `${baseUrl}/Users/${userId}`, type: 'User' }; }),
        meta: {
            resourceType: 'Group',
            location: `${baseUrl}/Groups/${group.id}`
        }
    };
}

async function getUsersWithAccessToApp(app) {
    assert.strictEqual(typeof app, 'object');

    const result = await users.list();
    const allowedUsers = result.filter((user) => apps.canAccess(app, user));
    return allowedUsers;
}

async function getGroupsWithAccessToApp(app) {
    assert.strictEqual(typeof app, 'object');

    const allGroups = await groups.listWithMembers();
    return allGroups.filter(function (group) {
        return app.accessRestriction === null || app.accessRestriction.groups?.includes(group.id);
    });
}

function parseFilter(filterString) {
    if (!filterString) return null;

    const eqMatch = filterString.match(/^(\w+)\s+eq\s+"([^"]+)"$/i);
    if (eqMatch) {
        return { attribute: eqMatch[1].toLowerCase(), operator: 'eq', value: eqMatch[2] };
    }

    const coMatch = filterString.match(/^(\w+)\s+co\s+"([^"]+)"$/i);
    if (coMatch) {
        return { attribute: coMatch[1].toLowerCase(), operator: 'co', value: coMatch[2] };
    }

    const swMatch = filterString.match(/^(\w+)\s+sw\s+"([^"]+)"$/i);
    if (swMatch) {
        return { attribute: swMatch[1].toLowerCase(), operator: 'sw', value: swMatch[2] };
    }

    return null;
}

function matchesFilter(user, filter) {
    if (!filter) return true;

    let userValue;
    switch (filter.attribute) {
    case 'username':
        userValue = user.username || '';
        break;
    case 'email':
    case 'emails.value':
        userValue = user.email || '';
        break;
    case 'displayname':
        userValue = user.displayName || '';
        break;
    case 'id':
        userValue = user.id;
        break;
    default:
        return true;
    }

    const lowerUserValue = userValue.toLowerCase();
    const lowerFilterValue = filter.value.toLowerCase();

    switch (filter.operator) {
    case 'eq':
        return lowerUserValue === lowerFilterValue;
    case 'co':
        return lowerUserValue.includes(lowerFilterValue);
    case 'sw':
        return lowerUserValue.startsWith(lowerFilterValue);
    default:
        return true;
    }
}

function getBaseUrl() {
    return `http://${'127.0.0.1'}:${constants.SCIM_PORT}/v2`;
}

async function listUsers(req, res, next) {
    trace(`listUsers: filter=${req.query.filter} startIndex=${req.query.startIndex} count=${req.query.count}`);

    const [error, allUsers] = await safe(getUsersWithAccessToApp(req.scimApp));
    if (error) return next(new HttpError(500, error.message));

    const [groupsError, allGroups] = await safe(groups.listWithMembers());
    if (groupsError) return next(new HttpError(500, groupsError.message));

    const filter = parseFilter(req.query.filter);
    const filteredUsers = allUsers.filter(user => matchesFilter(user, filter));

    const startIndex = Math.max(1, parseInt(req.query.startIndex, 10) || 1);
    const count = Math.min(100, Math.max(1, parseInt(req.query.count, 10) || 100));

    const totalResults = filteredUsers.length;
    const startOffset = startIndex - 1;
    const paginatedUsers = filteredUsers.slice(startOffset, startOffset + count);

    const baseUrl = getBaseUrl();

    const response = {
        schemas: [SCIM_SCHEMAS.LIST_RESPONSE],
        totalResults,
        startIndex,
        itemsPerPage: paginatedUsers.length,
        Resources: paginatedUsers.map(user => userToScimResource(user, req.scimApp, baseUrl, allGroups))
    };

    res.set('Content-Type', 'application/scim+json');
    next(new HttpSuccess(200, response));
}

async function getUser(req, res, next) {
    trace(`getUser: id=${req.params.id}`);

    const [error, allUsers] = await safe(getUsersWithAccessToApp(req.scimApp));
    if (error) return next(new HttpError(500, error.message));

    const [groupsError, allGroups] = await safe(groups.listWithMembers());
    if (groupsError) return next(new HttpError(500, groupsError.message));

    const user = allUsers.find(u => u.id === req.params.id);
    if (!user) {
        res.status(404).json(scimError(404, null, 'User not found'));
        return;
    }

    const baseUrl = getBaseUrl();
    res.set('Content-Type', 'application/scim+json');
    next(new HttpSuccess(200, userToScimResource(user, req.scimApp, baseUrl, allGroups)));
}

function matchesGroupFilter(group, filter) {
    if (!filter) return true;

    let groupValue;
    switch (filter.attribute) {
    case 'displayname':
        groupValue = group.name || '';
        break;
    case 'id':
        groupValue = group.id;
        break;
    default:
        return true;
    }

    const lowerGroupValue = groupValue.toLowerCase();
    const lowerFilterValue = filter.value.toLowerCase();

    switch (filter.operator) {
    case 'eq':
        return lowerGroupValue === lowerFilterValue;
    case 'co':
        return lowerGroupValue.includes(lowerFilterValue);
    case 'sw':
        return lowerGroupValue.startsWith(lowerFilterValue);
    default:
        return true;
    }
}

async function listGroups(req, res, next) {
    trace(`listGroups: filter=${req.query.filter} startIndex=${req.query.startIndex} count=${req.query.count}`);

    const [error, allGroups] = await safe(getGroupsWithAccessToApp(req.scimApp));
    if (error) return next(new HttpError(500, error.message));

    const [usersError, allowedUsers] = await safe(getUsersWithAccessToApp(req.scimApp));
    if (usersError) return next(new HttpError(500, usersError.message));
    const existingUserIds = new Set(allowedUsers.map(user => user.id));

    const filter = parseFilter(req.query.filter);
    const filteredGroups = allGroups.filter(group => matchesGroupFilter(group, filter));

    const startIndex = Math.max(1, parseInt(req.query.startIndex, 10) || 1);
    const count = Math.min(100, Math.max(1, parseInt(req.query.count, 10) || 100));

    const totalResults = filteredGroups.length;
    const startOffset = startIndex - 1;
    const paginatedGroups = filteredGroups.slice(startOffset, startOffset + count);

    const baseUrl = getBaseUrl();

    const response = {
        schemas: [SCIM_SCHEMAS.LIST_RESPONSE],
        totalResults,
        startIndex,
        itemsPerPage: paginatedGroups.length,
        Resources: paginatedGroups.map(group => groupToScimResource(group, baseUrl, existingUserIds))
    };

    res.set('Content-Type', 'application/scim+json');
    next(new HttpSuccess(200, response));
}

async function getGroup(req, res, next) {
    trace(`getGroup: id=${req.params.id}`);

    const [error, allGroups] = await safe(getGroupsWithAccessToApp(req.scimApp));
    if (error) return next(new HttpError(500, error.message));

    const group = allGroups.find(g => g.id === req.params.id);
    if (!group) {
        res.status(404).json(scimError(404, null, 'Group not found'));
        return;
    }

    const [usersError, allowedUsers] = await safe(getUsersWithAccessToApp(req.scimApp));
    if (usersError) return next(new HttpError(500, usersError.message));
    const existingUserIds = new Set(allowedUsers.map(user => user.id));

    const baseUrl = getBaseUrl();
    res.set('Content-Type', 'application/scim+json');
    next(new HttpSuccess(200, groupToScimResource(group, baseUrl, existingUserIds)));
}

async function getServiceProviderConfig(req, res, next) {
    trace('getServiceProviderConfig');

    const baseUrl = getBaseUrl();

    const config = {
        schemas: [SCIM_SCHEMAS.SERVICE_PROVIDER_CONFIG],
        documentationUri: 'https://git.cloudron.io/s42/workspace',
        patch: { supported: false },
        bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 },
        filter: { supported: true, maxResults: 100 },
        changePassword: { supported: false },
        sort: { supported: false },
        etag: { supported: false },
        authenticationSchemes: [
            {
                type: 'oauthbearertoken',
                name: 'OAuth Bearer Token',
                description: 'Authentication using the bearer token the workspace provides to each app',
                specUri: 'https://tools.ietf.org/html/rfc6750',
                primary: true
            }
        ],
        meta: {
            resourceType: 'ServiceProviderConfig',
            location: `${baseUrl}/ServiceProviderConfig`
        }
    };

    res.set('Content-Type', 'application/scim+json');
    next(new HttpSuccess(200, config));
}

async function getResourceTypes(req, res, next) {
    trace('getResourceTypes');

    const baseUrl = getBaseUrl();

    const resourceTypes = [
        {
            schemas: [SCIM_SCHEMAS.RESOURCE_TYPE],
            id: 'User',
            name: 'User',
            endpoint: '/Users',
            description: 'User Account',
            schema: SCIM_SCHEMAS.USER,
            schemaExtensions: [],
            meta: {
                resourceType: 'ResourceType',
                location: `${baseUrl}/ResourceTypes/User`
            }
        },
        {
            schemas: [SCIM_SCHEMAS.RESOURCE_TYPE],
            id: 'Group',
            name: 'Group',
            endpoint: '/Groups',
            description: 'Group',
            schema: SCIM_SCHEMAS.GROUP,
            schemaExtensions: [],
            meta: {
                resourceType: 'ResourceType',
                location: `${baseUrl}/ResourceTypes/Group`
            }
        }
    ];

    res.set('Content-Type', 'application/scim+json');
    next(new HttpSuccess(200, {
        schemas: [SCIM_SCHEMAS.LIST_RESPONSE],
        totalResults: resourceTypes.length,
        Resources: resourceTypes
    }));
}

async function getSchemas(req, res, next) {
    trace('getSchemas');

    const baseUrl = getBaseUrl();

    const schemas = [
        {
            schemas: [SCIM_SCHEMAS.SCHEMA],
            id: SCIM_SCHEMAS.USER,
            name: 'User',
            description: 'User Account',
            attributes: [
                {
                    name: 'userName',
                    type: 'string',
                    multiValued: false,
                    description: 'Unique identifier for the User',
                    required: true,
                    caseExact: false,
                    mutability: 'readOnly',
                    returned: 'default',
                    uniqueness: 'server'
                },
                {
                    name: 'name',
                    type: 'complex',
                    multiValued: false,
                    description: 'The components of the user\'s name',
                    required: false,
                    mutability: 'readOnly',
                    returned: 'default',
                    subAttributes: [
                        { name: 'formatted', type: 'string', multiValued: false, description: 'Full name', mutability: 'readOnly', returned: 'default' },
                        { name: 'familyName', type: 'string', multiValued: false, description: 'Family name', mutability: 'readOnly', returned: 'default' },
                        { name: 'givenName', type: 'string', multiValued: false, description: 'Given name', mutability: 'readOnly', returned: 'default' }
                    ]
                },
                {
                    name: 'displayName',
                    type: 'string',
                    multiValued: false,
                    description: 'Display name',
                    required: false,
                    mutability: 'readOnly',
                    returned: 'default'
                },
                {
                    name: 'emails',
                    type: 'complex',
                    multiValued: true,
                    description: 'Email addresses',
                    required: false,
                    mutability: 'readOnly',
                    returned: 'default',
                    subAttributes: [
                        { name: 'value', type: 'string', multiValued: false, description: 'Email address', mutability: 'readOnly', returned: 'default' },
                        { name: 'primary', type: 'boolean', multiValued: false, description: 'Is primary email', mutability: 'readOnly', returned: 'default' }
                    ]
                },
                {
                    name: 'active',
                    type: 'boolean',
                    multiValued: false,
                    description: 'User active status',
                    required: false,
                    mutability: 'readOnly',
                    returned: 'default'
                },
                {
                    name: 'external',
                    type: 'boolean',
                    multiValued: false,
                    description: 'External users do not get access to apps that allow all users',
                    required: false,
                    mutability: 'readOnly',
                    returned: 'default'
                },
                {
                    name: 'roles',
                    type: 'complex',
                    multiValued: true,
                    description: 'Roles for the user. admin is set for workspace admins',
                    required: false,
                    mutability: 'readOnly',
                    returned: 'default',
                    subAttributes: [
                        { name: 'value', type: 'string', multiValued: false, description: 'Role value', mutability: 'readOnly', returned: 'default' },
                        { name: 'display', type: 'string', multiValued: false, description: 'Role display name', mutability: 'readOnly', returned: 'default' }
                    ]
                },
                {
                    name: 'groups',
                    type: 'complex',
                    multiValued: true,
                    description: 'Groups the user belongs to',
                    required: false,
                    mutability: 'readOnly',
                    returned: 'default'
                }
            ],
            meta: {
                resourceType: 'Schema',
                location: `${baseUrl}/Schemas/${encodeURIComponent(SCIM_SCHEMAS.USER)}`
            }
        },
        {
            schemas: [SCIM_SCHEMAS.SCHEMA],
            id: SCIM_SCHEMAS.GROUP,
            name: 'Group',
            description: 'Group',
            attributes: [
                {
                    name: 'displayName',
                    type: 'string',
                    multiValued: false,
                    description: 'Display name of the Group',
                    required: true,
                    caseExact: false,
                    mutability: 'readOnly',
                    returned: 'default',
                    uniqueness: 'server'
                },
                {
                    name: 'members',
                    type: 'complex',
                    multiValued: true,
                    description: 'Members of the Group',
                    required: false,
                    mutability: 'readOnly',
                    returned: 'default',
                    subAttributes: [
                        { name: 'value', type: 'string', multiValued: false, description: 'User id', mutability: 'readOnly', returned: 'default' },
                        { name: '$ref', type: 'reference', multiValued: false, description: 'User resource location', mutability: 'readOnly', returned: 'default' },
                        { name: 'type', type: 'string', multiValued: false, description: 'Resource type', mutability: 'readOnly', returned: 'default' }
                    ]
                }
            ],
            meta: {
                resourceType: 'Schema',
                location: `${baseUrl}/Schemas/${encodeURIComponent(SCIM_SCHEMAS.GROUP)}`
            }
        }
    ];

    res.set('Content-Type', 'application/scim+json');
    next(new HttpSuccess(200, {
        schemas: [SCIM_SCHEMAS.LIST_RESPONSE],
        totalResults: schemas.length,
        Resources: schemas
    }));
}

function methodNotAllowed(req, res) {
    res.status(405).json(scimError(405, null, 'Method not allowed. This SCIM endpoint is read-only.'));
}

function resourceNotSupported(req, res) {
    res.status(501).json(scimError(501, null, 'This resource type is not supported.'));
}

function notFound(req, res) {
    res.status(404).json(scimError(404, null, `Endpoint not found: ${req.method} ${req.path}`));
}

async function start() {
    assert(gHttpServer === null, 'SCIM server already started');

    const app = express();
    app.disable('x-powered-by');
    app.enable('trust proxy');

    app.use((req, res, next) => {
        res.set('Content-Type', 'application/scim+json');
        next();
    });

    app.get('/v2/ServiceProviderConfig', getServiceProviderConfig);
    app.get('/v2/ResourceTypes', getResourceTypes);
    app.get('/v2/Schemas', getSchemas);

    app.get('/v2/Users', authenticateApp, listUsers);
    app.get('/v2/Users/:id', authenticateApp, getUser);

    app.post('/v2/Users', methodNotAllowed);
    app.put('/v2/Users/:id', methodNotAllowed);
    app.patch('/v2/Users/:id', methodNotAllowed);
    app.delete('/v2/Users/:id', methodNotAllowed);

    app.get('/v2/Groups', authenticateApp, listGroups);
    app.get('/v2/Groups/:id', authenticateApp, getGroup);

    app.post('/v2/Groups', methodNotAllowed);
    app.put('/v2/Groups/:id', methodNotAllowed);
    app.patch('/v2/Groups/:id', methodNotAllowed);
    app.delete('/v2/Groups/:id', methodNotAllowed);

    app.all('/v2/Bulk', resourceNotSupported);
    app.all('/v2/Me', resourceNotSupported);
    app.all('/v2/.search', resourceNotSupported);

    app.use(notFound);

    app.use(middleware.lastMile());

    gHttpServer = http.createServer(app);

    log(`start: listening on 127.0.0.1:${constants.SCIM_PORT}`);
    await util.promisify(gHttpServer.listen.bind(gHttpServer))(constants.SCIM_PORT, '127.0.0.1');
}

async function stop() {
    if (!gHttpServer) return;

    trace('stopping');
    await util.promisify(gHttpServer.close.bind(gHttpServer))();
    gHttpServer = null;
}

export default {
    start,
    stop,
};
