
import { fetcher } from '@cloudron/pankow';

function create() {

  return {
    name: 'ApplinksModel',
    async list() {
      let result;
      try {
        result = await fetcher.get(`/api/v1/applinks`);
      } catch (e) {
        return [e];
      }

      if (result.status !== 200) return [result];
      return [null, result.body.applinks];
    },
    async add(applink) {
      let result;
      try {
        result = await fetcher.post(`/api/v1/applinks`, applink);
      } catch (e) {
        return [e];
      }

      if (result.status !== 201) return [result];
      return [null, result.body];
    },
    async update(id, applink) {
      let result;
      try {
        result = await fetcher.post(`/api/v1/applinks/${id}`, applink);
      } catch (e) {
        return [e];
      }

      if (result.status !== 200) return [result];
      return [null];
    },
    async remove(id) {
      let result;
      try {
        result = await fetcher.del(`/api/v1/applinks/${id}`, null);
      } catch (e) {
        return [e];
      }

      if (result.status !== 204) return [result];
      return [null];
    },
  };
}

export default {
  create,
};
