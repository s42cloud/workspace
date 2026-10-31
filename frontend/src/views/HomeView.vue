<script setup>
import { inject, ref, computed } from 'vue';
import { TextInput } from '@cloudron/pankow';
import AppGrid from '../components/AppGrid.vue';

const apps = inject('apps');
const search = ref('');

const filteredApps = computed(() => {
  const query = search.value.trim().toLowerCase();
  if (!query) return apps.value;

  return apps.value.filter((app) => {
    const haystack = `${app.name || ''} ${app.description || ''}`.toLowerCase();
    return haystack.includes(query);
  });
});
</script>

<template>
  <div class="home">
    <div class="search">
      <TextInput v-model="search" placeholder="Find an app" />
    </div>
    <p v-if="filteredApps.length === 0" class="empty">No apps</p>
    <AppGrid v-else :apps="filteredApps" />
  </div>
</template>

<style scoped>
.home {
  padding: 96px 24px 24px;
}

.search {
  max-width: 420px;
  margin: 0 auto 28px;
}

.empty {
  text-align: center;
  color: var(--pankow-color-text-secondary);
}
</style>
