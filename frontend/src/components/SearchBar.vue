<script setup>
import { ref } from 'vue';
import { Icon } from '@cloudron/pankow';

const model = defineModel({ type: String, default: '' });
const props = defineProps({
  placeholder: { type: String, default: 'Search' }
});
const emit = defineEmits(['keydown']);
const input = ref(null);

function focusInput() {
  input.value.focus();
}

function onKeydown(event) {
  emit('keydown', event);
}

defineExpose({ focus: focusInput });
</script>

<template>
  <div class="search-bar" @click="focusInput">
    <Icon icon="fa-solid fa-magnifying-glass" class="search-icon" aria-hidden="true" />
    <input
      ref="input"
      v-model="model"
      type="text"
      :placeholder="props.placeholder"
      class="search-input"
      autocomplete="off"
      @keydown="onKeydown"
    />
  </div>
</template>

<style scoped>
.search-bar {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  max-width: 640px;
  margin: 0 auto;
  padding: 0 16px;
  height: 52px;
  border-radius: 14px;
  background: var(--pankow-input-background-color);
  border: 1px solid var(--pankow-input-border-color);
  cursor: text;
}

.search-icon {
  color: #9ca3af;
  font-size: 18px;
  flex-shrink: 0;
}

.search-input {
  border: none;
  background: transparent;
  flex-grow: 1;
  font-size: 18px;
  color: var(--pankow-text-color);
  outline: none;
}

.search-input::placeholder {
  color: var(--pankow-color-text-secondary);
}
</style>
