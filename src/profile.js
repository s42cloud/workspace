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

export async function getBackgroundImage(user) {
    const token = await cloudron.dashboardToken(user);

    try {
        return await cloudron.requestBytes('/api/v1/profile/background_image', token, 'image/*');
    } catch (error) {
        if (error.status === 404) return null;
        throw error;
    }
}

export async function setBackgroundImage(user, buffer, contentType) {
    const token = await cloudron.dashboardToken(user);
    const form = new FormData();
    form.append('backgroundImage', new Blob([buffer], { type: contentType || 'image/png' }), 'background.png');
    return await cloudron.requestJson('/api/v1/profile/background_image', token, { method: 'POST', form });
}

export async function unsetBackgroundImage(user) {
    const token = await cloudron.dashboardToken(user);
    return await cloudron.requestJson('/api/v1/profile/background_image', token, { method: 'DELETE' });
}
