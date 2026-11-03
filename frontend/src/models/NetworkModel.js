
import { fetcher } from '@cloudron/pankow';

function create() {

  return {
    async getBlocklist() {
      let error, result;
      try {
        result = await fetcher.get(`/api/v1/network/blocklist`);
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 200) return [error || result];
      return [null, result.body.blocklist];
    },
    async setBlocklist(blocklist) {
      let error, result;
      try {
        result = await fetcher.post(`/api/v1/network/blocklist`, { blocklist });
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 200) return [error || result];
      return [null];
    },
    async getTrustedIps() {
      let error, result;
      try {
        result = await fetcher.get(`/api/v1/reverseproxy/trusted_ips`);
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 200) return [error || result];
      return [null, result.body.trustedIps];
    },
    async setTrustedIps(trustedIps) {
      let error, result;
      try {
        result = await fetcher.post(`/api/v1/reverseproxy/trusted_ips`, { trustedIps });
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
