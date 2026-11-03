
import { fetcher } from '@cloudron/pankow';
import { sleep } from '@cloudron/pankow/utils';

function create() {

  return {
    async wait(id, progressHandler = function () {}) {
      while (true) {
        let result;
        try {
          result = await fetcher.get(`/api/v1/tasks/${id}`);
        } catch (e) {
          return [e];
        }

        if (!result.body.active) return [result.body.error, result.body.result];

        progressHandler(result.body);

        await sleep(2000);
      }
    },
    async list() {
      let error, result;
      try {
        result = await fetcher.get(`/api/v1/tasks`, { page: 1, per_page: 100, active: 1 });
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 200) return [error || result];
      return [null, result.body.tasks];
    },
    async getByType(type) {
      let error, result;
      try {
        result = await fetcher.get(`/api/v1/tasks`, { type });
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 200) return [error || result];
      return [null, result.body.tasks];
    },
    async get(id) {
      let error, result;
      try {
        result = await fetcher.get(`/api/v1/tasks/${id}`);
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 200) return [error || result];
      return [null, result.body];
    },
    async stop(id) {
      let error, result;
      try {
        result = await fetcher.post(`/api/v1/tasks/${id}/stop`, {});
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
