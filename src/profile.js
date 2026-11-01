import * as cloudron from './cloudron.js';

export async function getProfile(user) {
    const token = await cloudron.dashboardToken(user);
    return await cloudron.requestJson('/api/v1/profile', token);
}

export async function setDisplayName(user, displayName) {
    const token = await cloudron.dashboardToken(user);
    return await cloudron.requestJson('/api/v1/profile/display_name', token, {
        method: 'POST',
        json: { displayName }
    });
}

export async function setEmail(user, email, password) {
    const token = await cloudron.dashboardToken(user);
    return await cloudron.requestJson('/api/v1/profile/email', token, {
        method: 'POST',
        json: { email, password }
    });
}

export async function setFallbackEmail(user, fallbackEmail, password) {
    const token = await cloudron.dashboardToken(user);
    return await cloudron.requestJson('/api/v1/profile/fallback_email', token, {
        method: 'POST',
        json: { fallbackEmail, password }
    });
}

export async function setPassword(user, password, newPassword) {
    const token = await cloudron.dashboardToken(user);
    return await cloudron.requestJson('/api/v1/profile/password', token, {
        method: 'POST',
        json: { password, newPassword }
    });
}

export async function getSessions(user) {
    const token = await cloudron.dashboardToken(user);
    return await cloudron.requestJson('/api/v1/profile/sessions', token);
}

export async function removeSession(user, id) {
    const token = await cloudron.dashboardToken(user);
    return await cloudron.requestJson(`/api/v1/profile/sessions/${encodeURIComponent(id)}`, token, {
        method: 'DELETE'
    });
}

export async function removeAllSessions(user) {
    const token = await cloudron.dashboardToken(user);
    return await cloudron.requestJson('/api/v1/profile/sessions', token, {
        method: 'DELETE'
    });
}

export async function setTotpSecret(user) {
    const token = await cloudron.dashboardToken(user);
    return await cloudron.requestJson('/api/v1/profile/totp_secret', token, {
        method: 'POST'
    });
}

export async function enableTotp(user, totpToken) {
    const token = await cloudron.dashboardToken(user);
    return await cloudron.requestJson('/api/v1/profile/totp_enable', token, {
        method: 'POST',
        json: { totpToken }
    });
}

export async function disableTotp(user, password) {
    const token = await cloudron.dashboardToken(user);
    return await cloudron.requestJson('/api/v1/profile/totp_disable', token, {
        method: 'POST',
        json: { password }
    });
}

export async function disablePasskey(user, password) {
    const token = await cloudron.dashboardToken(user);
    return await cloudron.requestJson('/api/v1/profile/passkey/disable', token, {
        method: 'POST',
        json: { password }
    });
}

export async function listAppPasswords(user) {
    const token = await cloudron.dashboardToken(user);
    return await cloudron.requestJson('/api/v1/app_passwords', token);
}

export async function addAppPassword(user, { identifiers, name, expirationTime }) {
    const token = await cloudron.dashboardToken(user);
    return await cloudron.requestJson('/api/v1/app_passwords', token, {
        method: 'POST',
        json: { identifiers, name, expirationTime }
    });
}

export async function removeAppPassword(user, id) {
    const token = await cloudron.dashboardToken(user);
    return await cloudron.requestJson(`/api/v1/app_passwords/${encodeURIComponent(id)}`, token, {
        method: 'DELETE'
    });
}

export async function setAvatar(user, buffer, contentType) {
    const token = await cloudron.dashboardToken(user);
    const form = new FormData();
    form.append('avatar', new Blob([buffer], { type: contentType || 'image/png' }), 'avatar.png');
    return await cloudron.requestJson('/api/v1/profile/avatar', token, { method: 'POST', form });
}

export async function unsetAvatar(user) {
    const token = await cloudron.dashboardToken(user);
    return await cloudron.requestJson('/api/v1/profile/avatar', token, { method: 'DELETE' });
}

export async function getAvatar(user, id) {
    const token = await cloudron.dashboardToken(user);
    return await cloudron.requestBytes(`/api/v1/profile/avatar/${encodeURIComponent(id)}`, token, 'image/*');
}
