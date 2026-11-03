
import { fetcher } from '@cloudron/pankow';

function create() {

  return {
    async listDomains() {
      let result;
      try {
        result = await fetcher.get(`/api/v1/mail`);
      } catch (e) {
        return [e];
      }

      if (result.status !== 200) return [result];
      return [null, result.body.domains];
    },
    async list(domain) {
      const perPage = 5000;

      let page = 1;
      let mailboxes = [];

      while (true) {
        let result;
        try {
          result = await fetcher.get(`/api/v1/mail/${domain}/mailboxes`, { page, per_page: perPage });
        } catch (e) {
          return [e];
        }

        if (result.status !== 200) return [result];

        mailboxes = mailboxes.concat(result.body.mailboxes);

        if (result.body.mailboxes.length < perPage) break;

        page++;
      }

      return [null, mailboxes];
    },
    async add(domain, name, options) {
      const data = {
        name: name,
        ownerId: options.ownerId,
        ownerType: options.ownerType,
        active: !!options.active,
        skipFromValidation: !!options.skipFromValidation,
        enablePop3: !!options.enablePop3,
        storageQuota: options.storageQuota || 0,
        messagesQuota: options.messagesQuota || 0,
      };

      let result;
      try {
        result = await fetcher.post(`/api/v1/mail/${domain}/mailboxes`, data);
      } catch (e) {
        return [e];
      }

      if (result.status !== 201) return [result];
      return [null];
    },
    async update(domain, name, options) {
      const data = {};
      for (const key of [ 'active', 'enablePop3', 'storageQuota', 'messagesQuota' ]) {
        if (key in options) data[key] = options[key];
      }

      let result;
      try {
        result = await fetcher.post(`/api/v1/mail/${domain}/mailboxes/${name}`, data);
      } catch (e) {
        return [e];
      }

      if (result.status !== 204) return [result];
      return [null];
    },
    async setAliases(domain, name, aliases) {
      let result;
      try {
        result = await fetcher.put(`/api/v1/mail/${domain}/mailboxes/${name}/aliases`, { aliases });
      } catch (e) {
        return [e];
      }

      if (result.status !== 202) return [result];
      return [null];
    },
    async setNotes(domain, name, notes) {
      let result;
      try {
        result = await fetcher.post(`/api/v1/mail/${domain}/mailboxes/${name}/notes`, { notes });
      } catch (e) {
        return [e];
      }

      if (result.status !== 200) return [result];
      return [null];
    },
    async remove(domain, name, deleteMails = false) {
      let result;
      try {
        result = await fetcher.del(`/api/v1/mail/${domain}/mailboxes/${name}`, { deleteMails });
      } catch (e) {
        return [e];
      }

      if (result.status !== 201) return [result];
      return [null];
    },
  };
}

export default {
  create,
};
