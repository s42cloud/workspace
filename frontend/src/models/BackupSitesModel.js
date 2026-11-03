
import { fetcher } from '@cloudron/pankow';

function create() {

  return {
    async list() {
      const page = 1;
      const per_page = 1000;

      let error, result;
      try {
        result = await fetcher.get(`/api/v1/backup_sites`, { page, per_page });
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 200) return [error || result];
      return [null, result.body.backupSites];
    },
    async add(name, format, provider, config, schedule, retention, limits = null) {
      const data = {
        name,
        format,
        contents: null,
        enableForUpdates: true,
        provider,
        config,
        schedule,
        retention,
      };

      if (limits !== null) data.limits = limits;

      let error, result;
      try {
        result = await fetcher.post(`/api/v1/backup_sites`, data);
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 200) return [error || result];
      return [null, result.body.id];
    },
    async get(id) {
      let error, result;
      try {
        result = await fetcher.get(`/api/v1/backup_sites/${id}`);
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 200) return [error || result];

      return [null, result.body];
    },
    async del(id) {
      let error, result;
      try {
        result = await fetcher.del(`/api/v1/backup_sites/${id}`, {});
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 204) return [error || result];
      return [null];
    },
    async createBackup(id) {
      let error, result;
      try {
        result = await fetcher.post(`/api/v1/backup_sites/${id}/create_backup`, {});
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 202) return [error || result];
      return [null, result.body.taskId];
    },
    async setRetention(id, retention) {
      let error, result;
      try {
        result = await fetcher.post(`/api/v1/backup_sites/${id}/configure/retention`, { retention });
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 200) return [error || result];
      return [null];
    },
    async setName(id, name) {
      let error, result;
      try {
        result = await fetcher.post(`/api/v1/backup_sites/${id}/configure/name`, { name });
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 200) return [error || result];
      return [null];
    },
    async setLimits(id, limits) {
      let error, result;
      try {
        result = await fetcher.post(`/api/v1/backup_sites/${id}/configure/limits`, { limits });
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 200) return [error || result];
      return [null];
    },
    async setSchedule(id, schedule) {
      let error, result;
      try {
        result = await fetcher.post(`/api/v1/backup_sites/${id}/configure/schedule`, { schedule });
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 200) return [error || result];
      return [null];
    },
    async setEncryption(id, encryptionPassword, encryptedFilenames, encryptionPasswordHint = '') {
      let error, result;
      try {
        result = await fetcher.post(`/api/v1/backup_sites/${id}/configure/encryption`, { encryptionPassword, encryptedFilenames, encryptionPasswordHint });
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 200) return [error || result];
      return [null];
    },
    async setConfig(id, config) {
      let error, result;
      try {
        result = await fetcher.post(`/api/v1/backup_sites/${id}/configure/config`, { config });
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 200) return [error || result];
      return [null];
    },
    async cleanup(id) {
      let error, result;
      try {
        result = await fetcher.post(`/api/v1/backup_sites/${id}/cleanup`, {});
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 202) return [error || result];
      return [null, result.body.taskId];
    },
    async status(id) {
      let error, result;
      try {
        result = await fetcher.get(`/api/v1/backup_sites/${id}/status`);
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 200) return [error || result];
      return [null, result.body];
    },
    async remount(id) {
      let error, result;
      try {
        result = await fetcher.post(`/api/v1/backup_sites/${id}/remount`, {});
      } catch (e) {
        error = e;
      }

      if (error || result.status !== 202) return [error || result];
      return [null, result.body];
    },
  };
}

const backupRetentions = [
  { name: '2 days', id: { keepWithinSecs: 2 * 24 * 60 * 60 }},
  { name: '1 week', id: { keepWithinSecs: 7 * 24 * 60 * 60 }}, // default
  { name: '1 month', id: { keepWithinSecs: 30 * 24 * 60 * 60 }},
  { name: '3 months', id: { keepWithinSecs: 3 * 30 * 24 * 60 * 60 }},
  { name: '2 daily, 4 weekly', id: { keepDaily: 2, keepWeekly: 4 }},
  { name: '3 daily, 4 weekly, 6 monthly', id: { keepDaily: 3, keepWeekly: 4, keepMonthly: 6 }},
  { name: '7 daily, 4 weekly, 12 monthly', id: { keepDaily: 7, keepWeekly: 4, keepMonthly: 12 }},
  { name: 'Forever', id: { keepWithinSecs: -1 }}
];

export default {
  create,
  backupRetentions,
};
