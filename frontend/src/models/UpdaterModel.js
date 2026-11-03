
import { fetcher } from '@cloudron/pankow';

function create() {

  return {
    async getBoxUpdate() {
      let error, result;
      try {
        result = await fetcher.get(`/api/v1/updater/box_update`);
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 200) return [error || result];
      return [null, result.body.update];
    },
    async getAutoupdateConfig() {
      let error, result;
      try {
        result = await fetcher.get(`/api/v1/updater/autoupdate_config`);
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 200) return [error || result];
      return [null, result.body];
    },
    async setAutoupdateConfig(schedule, policy) {
      let error, result;
      try {
        result = await fetcher.post(`/api/v1/updater/autoupdate_config`, { schedule, policy });
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 200) return [error || result];
      return [null];
    },
    async checkBoxUpdate() {
      let error, result;
      try {
        result = await fetcher.post(`/api/v1/updater/check_box_update`, {});
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 200) return [error || result];
      return [null];
    },
    async update(skipBackup = false) {
      let error, result;
      try {
        result = await fetcher.post(`/api/v1/updater/box_update`, { skipBackup });
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 202) return [error || result];
      return [null, result.body.taskId];
    },
  };
}

export default {
  create,
};
