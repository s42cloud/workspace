import database from './database.js';

const ACTION_USER_LOGIN = 'user.login';
const ACTION_USER_LOGIN_GHOST = 'user.login.ghost';

function loginAction(user) {
    return user.ghostLogin ? ACTION_USER_LOGIN_GHOST : ACTION_USER_LOGIN;
}

async function add(action, source, data) {
    database.run('INSERT INTO eventlog (action, sourceJson, dataJson) VALUES (?, ?, ?)', action, JSON.stringify(source || {}), JSON.stringify(data || {}));
}

async function list({ limit = 100 } = {}) {
    return database.all('SELECT * FROM eventlog ORDER BY id DESC LIMIT ?', limit).map(function (row) {
        return { id: row.id, action: row.action, source: JSON.parse(row.sourceJson), data: JSON.parse(row.dataJson), creationTime: row.creationTime };
    });
}

export default {
    add,
    list,
    loginAction,
    ACTION_USER_LOGIN,
};
