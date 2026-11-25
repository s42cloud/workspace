import assert from 'node:assert';
import BoxError from './boxerror.js';
import crypto from 'node:crypto';
import database from './database.js';
import eventlog from './eventlog.js';

// User groups. Apps see them through the groups claim and SCIM.

function validateName(name) {
    if (name.length < 1) return new BoxError(BoxError.BAD_FIELD, 'name must be atleast 1 char');
    if (name.length >= 200) return new BoxError(BoxError.BAD_FIELD, 'name too long');
    if (/[^a-zA-Z0-9.-]/.test(name)) return new BoxError(BoxError.BAD_FIELD, 'name can only contain alphanumerals, dot and -');
    return null;
}

function postProcess(row) {
    if (!row) return null;
    const { userIds, ...group } = row;
    if (userIds !== undefined) group.userIds = userIds ? userIds.split(',') : [];
    group.source = '';
    return group;
}

async function add({ name }, auditSource) {
    assert.strictEqual(typeof name, 'string');

    name = name.toLowerCase();
    const error = validateName(name);
    if (error) throw error;

    const id = 'gid-' + crypto.randomUUID();
    try {
        await database.run('INSERT INTO userGroups (id, name) VALUES (?, ?)', id, name);
    } catch (insertError) {
        if (database.isUniqueError(insertError)) throw new BoxError(BoxError.ALREADY_EXISTS, 'group already exists');
        throw insertError;
    }

    await eventlog.add('group.add', auditSource, { groupId: id, name });
    return { id, name };
}

async function update(group, { name }, auditSource) {
    name = name.toLowerCase();
    const error = validateName(name);
    if (error) throw error;

    try {
        await database.run('UPDATE userGroups SET name = ? WHERE id = ?', name, group.id);
    } catch (updateError) {
        if (database.isUniqueError(updateError)) throw new BoxError(BoxError.ALREADY_EXISTS, 'group already exists');
        throw updateError;
    }
    await eventlog.add('group.update', auditSource, { groupId: group.id, name });
}

async function del(group, auditSource) {
    const result = await database.run('DELETE FROM userGroups WHERE id = ?', group.id);
    if (result.changes !== 1) throw new BoxError(BoxError.NOT_FOUND, 'Group not found');
    await eventlog.add('group.remove', auditSource, { groupId: group.id, name: group.name });
}

const WITH_MEMBERS = `SELECT userGroups.*, GROUP_CONCAT(groupMembers.userId) AS userIds FROM userGroups
    LEFT OUTER JOIN groupMembers ON userGroups.id = groupMembers.groupId`;

async function get(id) {
    return postProcess(await database.get(`${WITH_MEMBERS} WHERE userGroups.id = ? GROUP BY userGroups.id`, id));
}

async function getWithMembers(id) {
    return await get(id);
}

async function list() {
    return (await database.all('SELECT * FROM userGroups ORDER BY name')).map(postProcess);
}

async function listWithMembers() {
    return (await database.all(`${WITH_MEMBERS} GROUP BY userGroups.id ORDER BY userGroups.name`)).map(postProcess);
}

async function getMemberIds(groupId) {
    return (await database.all('SELECT userId FROM groupMembers WHERE groupId = ?', groupId)).map(r => r.userId);
}

async function setMembers(group, userIds, auditSource) {
    assert(Array.isArray(userIds));

    await database.transaction(async function (query) {
        await query('DELETE FROM groupMembers WHERE groupId = ?', group.id);
        for (const userId of new Set(userIds)) await query('INSERT INTO groupMembers (groupId, userId) VALUES (?, ?)', group.id, userId);
    });
    await eventlog.add('group.members', auditSource, { groupId: group.id, userIds });
}

// replaces the groups of a user
async function setMembership(user, groupIds, auditSource) {
    assert(Array.isArray(groupIds));

    await database.transaction(async function (query) {
        await query('DELETE FROM groupMembers WHERE userId = ?', user.id);
        for (const groupId of new Set(groupIds)) await query('INSERT INTO groupMembers (groupId, userId) VALUES (?, ?)', groupId, user.id);
    });
    await eventlog.add('user.groups', auditSource, { userId: user.id, groupIds });
}

export default {
    add,
    update,
    del,
    get,
    getWithMembers,
    list,
    listWithMembers,
    getMemberIds,
    setMembers,
    setMembership,
};
