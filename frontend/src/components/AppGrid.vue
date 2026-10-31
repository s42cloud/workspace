<script setup>
import { Icon } from '@cloudron/pankow';

defineProps({
  apps: {
    type: Array,
    default: () => []
  }
});

const FALLBACK_ICON = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="12" fill="#9ca3af" opacity="0.35"/></svg>'
);
</script>

<template>
  <div class="app-grid">
    <a
      v-for="app in apps"
      :key="`${app.kind}-${app.id}`"
      class="app-tile"
      :href="app.location || undefined"
      :target="app.location ? '_blank' : undefined"
      rel="noopener noreferrer"
    >
      <div class="app-tile-icon">
        <img v-if="app.iconUrl" :src="app.iconUrl" :alt="app.name" v-fallback-image="FALLBACK_ICON" />
        <Icon v-else icon="fa-solid fa-cube" class="app-tile-icon-fallback" />
      </div>
      <div class="app-tile-name" :title="app.name">{{ app.name }}</div>
    </a>
  </div>
</template>

<style scoped>
.app-grid {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 16px;
  width: 100%;
  max-width: 864px;
  margin: 0 auto;
}

.app-tile {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  width: 120px;
  padding: 16px 8px;
  border-radius: var(--pankow-border-radius);
  text-decoration: none;
  color: inherit;
  transition: background-color 0.15s ease;
}

.app-tile:hover {
  background: var(--pankow-color-background-hover);
}

.app-tile-icon {
  width: 64px;
  height: 64px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.app-tile-icon img {
  width: 64px;
  height: 64px;
  object-fit: contain;
}

.app-tile-icon-fallback {
  font-size: 40px;
  color: #9ca3af;
}

.app-tile-name {
  font-size: 14px;
  font-weight: var(--pankow-font-weight-bold);
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: center;
}
</style>
