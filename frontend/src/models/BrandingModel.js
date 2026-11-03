
import { fetcher } from '@cloudron/pankow';

const changeHandlers = {};
const KEYS = {
  NAME: 'name',
  FOOTER: 'footer',
  BACKGROUND: 'background', // only returns a URI with cachebusting
  AVATAR: 'avatar',         // only returns a URI with cachebusting
};

function notifyChange(key, value) {
  const listener = changeHandlers[key] || [];
  listener.forEach(h => h(value));
}

// key is one of KEYS
function onChange(key, handler) {
  if (typeof handler !== 'function') return;

  if (!changeHandlers[key]) changeHandlers[key] = [];

  changeHandlers[key].push(handler);
}

function create() {

  return {
    async getFooter() {
      let error, result;
      try {
        result = await fetcher.get(`/api/v1/branding/footer`);
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 200) return [error || result];
      return [null, result.body.footer];
    },
    async setFooter(footer) {
      let error, result;
      try {
        result = await fetcher.post(`/api/v1/branding/footer`, { footer });
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 200) return [error || result];

      notifyChange(KEYS.FOOTER, footer);

      return [null];
    },
    async setName(name) {
      let error, result;
      try {
        result = await fetcher.post(`/api/v1/branding/cloudron_name`, { name });
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 200) return [error || result];

      notifyChange(KEYS.NAME, name);

      return [null];
    },
    async setAvatar(file) {
      const fd = new FormData();
      fd.append('avatar', file);

      let error, result;
      try {
        result = await fetcher.post(`/api/v1/branding/cloudron_avatar`, fd);
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 200) return [error || result];

      notifyChange(KEYS.AVATAR, `/api/v1/cloudron/avatar?ts=${Date.now()}`);

      return [null];
    },
    async setBackground(file) {
      const fd = new FormData();
      if (file) fd.append('background', file);

      let error, result;
      try {
        result = await fetcher.post(`/api/v1/branding/cloudron_background`, fd);
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 200) return [error || result];

      notifyChange(KEYS.BACKGROUND, `/api/v1/cloudron/background?ts=${Date.now()}`);

      return [null];
    },
    async unsetBackground() {
      let error, result;
      try {
        result = await fetcher.del(`/api/v1/branding/cloudron_background`, null);
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 200) return [error || result];

      notifyChange(KEYS.BACKGROUND, `/api/v1/cloudron/background?ts=${Date.now()}`);

      return [null];
    },
  };
}

export default {
  KEYS,
  onChange,
  create,
};
