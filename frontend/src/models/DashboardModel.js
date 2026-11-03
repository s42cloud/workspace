
import { fetcher } from '@cloudron/pankow';

function create() {

  return {
    async config() {
      let error, result;
      try {
        result = await fetcher.get(`/api/v1/dashboard/config`);
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 200) return [error || result];
      return [null, result.body];
    },
    async prepareDomain(domain) {
      let error, result;
      try {
        result = await fetcher.post(`/api/v1/dashboard/prepare_location`, { domain });
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 202) return [error || result];
      return [null, result.body.taskId];
    },
    async setDomain(domain) {
      let error, result;
      try {
        result = await fetcher.post(`/api/v1/dashboard/location`, { domain });
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 204) return [error || result];
      return [null];
    },
  };
}

export default {
  create,
};
