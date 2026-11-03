
import { fetcher } from '@cloudron/pankow';

function create() {
  return {
    name: 'CloudronModel',
    async languages() {
      let error, result;
      try {
        result = await fetcher.get(`/api/v1/cloudron/languages`);
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 200) return [error || result];
      return [null, result.body.languages];
    },
    async getLanguage() {
      let error, result;
      try {
        result = await fetcher.get(`/api/v1/cloudron/language`);
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 200) return [error || result];
      return [null, result.body.language];
    },
    async setLanguage(language) {
      let error, result;
      try {
        result = await fetcher.post(`/api/v1/cloudron/language`, { language });
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 200) return [error || result];
      return [null];
    },
    async getTimeZone() {
      let error, result;
      try {
        result = await fetcher.get(`/api/v1/cloudron/time_zone`);
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 200) return [error || result];
      return [null, result.body.timeZone];
    },
    async setTimeZone(timeZone) {
      let error, result;
      try {
        result = await fetcher.post(`/api/v1/cloudron/time_zone`, { timeZone });
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 200) return [error || result];
      return [null];
    },
    async getDefaultApp(type) {
      let error, result;
      try {
        result = await fetcher.get(`/api/v1/cloudron/default_app/${type}`);
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 200) return [error || result];
      return [null, result.body.appId];
    },
    async setDefaultApp(type, appId) {
      let error, result;
      try {
        result = await fetcher.post(`/api/v1/cloudron/default_app/${type}`, { appId });
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 200) return [error || result];
      return [null];
    },
    async getRegistryConfig() {
      let error, result;
      try {
        result = await fetcher.get(`/api/v1/docker/registry_config`);
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 200) return [error || result];
      return [null, result.body];
    },
    async setRegistryConfig(config) {
      let error, result;
      try {
        result = await fetcher.post(`/api/v1/docker/registry_config`, config);
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 200) return [error || result];
      return [null];
    },
  };
}

export default {
  create,
};
