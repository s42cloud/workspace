
import { fetcher } from '@cloudron/pankow';

function create() {

  return {
    async memory() {
      let error, result;
      try {
        result = await fetcher.get(`/api/v1/system/memory`);
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 200) return [error || result];
      return [null, result.body];
    },
    async blockDevices() {
      let error, result;
      try {
        result = await fetcher.get(`/api/v1/system/block_devices`);
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 200) return [error || result];
      return [null, result.body.devices];
    },
    async cpus() {
      let error, result;
      try {
        result = await fetcher.get(`/api/v1/system/cpus`);
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 200) return [error || result];
      return [null, result.body.cpus];
    },
    async info() {
      let error, result;
      try {
        result = await fetcher.get(`/api/v1/system/info`);
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 200) return [error || result];
      return [null, result.body.info];
    },
    async reboot() {
      let error, result;
      try {
        result = await fetcher.post(`/api/v1/system/reboot`, {});
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 202) return [error || result];
      return [null];
    },
  };
}

export default {
  create,
};
