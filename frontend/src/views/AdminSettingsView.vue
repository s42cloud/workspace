<script setup>
import { onMounted, inject } from 'vue';
import { useRouter } from 'vue-router';
import { Button, Icon } from '@cloudron/pankow';
import Section from '../components/Section.vue';

const router = useRouter();
const profile = inject('profile');

const items = [{
  label: 'Users',
  icon: 'fa-solid fa-users',
  route: '/settings/users'
}, {
  label: 'Groups',
  icon: 'fa-solid fa-user-group',
  route: '/settings/groups'
}, {
  label: 'Apps',
  icon: 'fa-solid fa-cubes',
  route: '/settings/apps'
}, {
  label: 'Workspace',
  icon: 'fa-solid fa-globe',
  route: '/settings/workspace'
}];

onMounted(function () {
  if (!profile.value.isAtLeastAdmin) return router.replace('/');
});
</script>

<template>
  <div class="admin-settings-view">
    <Section title="Admin settings">
      <template #header-title>
        <span class="admin-settings-title">
          <Button tool plain icon="fa-solid fa-arrow-left" :href="'#/'" />
          <span>Admin settings</span>
        </span>
      </template>

      <div class="admin-settings-grid">
        <a v-for="item in items" :key="item.route" class="admin-settings-tile" :href="`#${item.route}`">
          <Icon :icon="item.icon" class="admin-settings-tile-icon" />
          <div class="admin-settings-tile-label">{{ item.label }}</div>
        </a>
      </div>
    </Section>
  </div>
</template>

<style scoped>
.admin-settings-view {
  max-width: 720px;
  width: 100%;
  margin: 0 auto;
  padding: var(--header-offset) 24px 48px;
  box-sizing: border-box;
}

.admin-settings-title {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.admin-settings-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
}

@media (max-width: 768px) {
  .admin-settings-grid {
    justify-content: center;
  }
}

.admin-settings-tile {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  width: 140px;
  padding: 20px 12px;
  border-radius: var(--pankow-border-radius);
  text-decoration: none;
  color: inherit;
  transition: background-color 0.15s ease;
}

.admin-settings-tile:hover {
  background: var(--pankow-color-background-hover);
}

.admin-settings-tile-icon {
  font-size: 32px;
  color: var(--pankow-color-text-secondary);
}

.admin-settings-tile-label {
  font-size: 14px;
  font-weight: var(--pankow-font-weight-bold);
}
</style>
