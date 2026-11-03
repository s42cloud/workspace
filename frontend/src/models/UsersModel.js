
import { fetcher } from '@cloudron/pankow';

function create() {

  return {
    async list() {
      const perPage = 5000;

      let page = 1;
      let users = [];

      while (true) {
        let result;
        try {
          result = await fetcher.get(`/api/v1/users`, { page, per_page: perPage });
        } catch (e) {
          return [e];
        }

        if (result.status !== 200) return [result];

        users = users.concat(result.body.users);

        if (result.body.users.length < perPage) break;

        page++;
      }

      users.forEach(u => {
        u.avatarUrl = `/api/v1/users/${u.id}/avatar`;
      });

      return [null, users];
    },
    async get(id) {
      let result;
      try {
        result = await fetcher.get(`/api/v1/users/${id}`);
      } catch (e) {
        return [e];
      }

      if (result.status !== 200) return [result];

      result.body.avatarUrl = `/api/v1/users/${id}/avatar`;
      return [null, result.body];
    },
    async add(user) {
      const data = {
        email: user.email,
        fallbackEmail: user.fallbackEmail,
        displayName: user.displayName,
        role: user.role
      };

      if (user.username) data.username = user.username;
      if (user.password) data.password = user.password;

      let result;
      try {
        result = await fetcher.post(`/api/v1/users`, data);
      } catch (e) {
        return [e];
      }

      if (result.status !== 201) return [result];

      result.body.avatarUrl = `/api/v1/users/${user.id}/avatar`;

      return [null, result.body];
    },
    async update(id, data) {
      let result;
      try {
        result = await fetcher.post(`/api/v1/users/${id}/profile`, data);
      } catch (e) {
        return [e];
      }

      if (result.status !== 204) return [result];

      return [null];
    },
    async remove(id) {
      let result;
      try {
        result = await fetcher.del(`/api/v1/users/${id}`, null);
      } catch (e) {
        return [e];
      }

      if (result.status !== 204) return [result];
      return [null];
    },
    async setLocalGroups(id, groupIds) {
      let result;
      try {
        result = await fetcher.put(`/api/v1/users/${id}/groups`, { groupIds });
      } catch (e) {
        return [e];
      }

      if (result.status !== 204) return [result];
      return [null];
    },
    async setRole(id, role) {
      let result;
      try {
        result = await fetcher.put(`/api/v1/users/${id}/role`, { role });
      } catch (e) {
        return [e];
      }

      if (result.status !== 204) return [result];
      return [null];
    },
    async setActive(id, active) {
      let result;
      try {
        result = await fetcher.put(`/api/v1/users/${id}/active`, { active });
      } catch (e) {
        return [e];
      }

      if (result.status !== 204) return [result];
      return [null];
    },
    async setAvatar(id, file) {
      const fd = new FormData();
      fd.append('avatar', file);

      let result;
      try {
        result = await fetcher.post(`/api/v1/users/${id}/avatar`, fd);
      } catch (e) {
        return [e];
      }

      if (result.status !== 204) return [result];
      return [null];
    },
    async unsetAvatar(id) {
      let result;
      try {
        result = await fetcher.del(`/api/v1/users/${id}/avatar`, null);
      } catch (e) {
        return [e];
      }

      if (result.status !== 204) return [result];
      return [null];
    },
    async getPasswordResetLink(id) {
      let result;
      try {
        result = await fetcher.get(`/api/v1/users/${id}/password_reset_link`);
      } catch (e) {
        return [e];
      }

      if (result.status !== 200) return [result];
      return [null, result.body.passwordResetLink];
    },
    async sendPasswordResetEmail(id, email) {
      let result;
      try {
        result = await fetcher.post(`/api/v1/users/${id}/send_password_reset_email`, { email });
      } catch (e) {
        return [e];
      }

      if (result.status !== 202) return [result];
      return [null];
    },
    async sendInviteEmail(id, email) {
      let result;
      try {
        result = await fetcher.post(`/api/v1/users/${id}/send_invite_email`, { email });
      } catch (e) {
        return [e];
      }

      if (result.status !== 202) return [result];
      return [null];
    },
    async inviteLink(id) {
      let result;
      try {
        result = await fetcher.get(`/api/v1/users/${id}/invite_link`);
      } catch (e) {
        return [e];
      }

      if (result.status !== 200) return [result];
      return [null, result.body.inviteLink];
    },
    async disableTotp(id) {
      let result;
      try {
        result = await fetcher.post(`/api/v1/users/${id}/totp_disable`, {});
      } catch (e) {
        return [e];
      }

      if (result.status !== 200) return [result];
      return [null];
    },
    async listApps(id) {
      let result;
      try {
        result = await fetcher.get(`/api/v1/users/${id}/apps`);
      } catch (e) {
        return [e];
      }

      if (result.status !== 200) return [result];
      return [null, result.body.apps];
    },
  };
}

export default {
  create,
};
