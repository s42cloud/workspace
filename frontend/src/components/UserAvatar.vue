<script setup>

import { ref, computed, watch } from 'vue';
import { hashColor, initials } from '../utils.js';

const props = defineProps({
  name: { type: String, default: '' },
  src: { type: String, default: '' },
  size: { type: Number, default: 32 },
  radius: { type: String, default: '50%' },
});

const errored = ref(false);

watch(() => props.src, () => {
  errored.value = false;
});

const showImage = computed(() => !!props.src && !errored.value);

const style = computed(() => ({
  background: showImage.value ? 'transparent' : hashColor(props.name),
  width: `${props.size}px`,
  height: `${props.size}px`,
  fontSize: `${Math.round(props.size * 0.42)}px`,
  borderRadius: props.radius,
}));

</script>

<template>
  <span class="user-avatar" :style="style">
    <img v-if="showImage" :src="src" class="user-avatar-img" alt="" @error="errored = true" />
    <span v-else class="user-avatar-initials">{{ initials(name) }}</span>
  </span>
</template>

<style scoped>

.user-avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #fff;
  font-weight: 600;
  flex-shrink: 0;
  user-select: none;
  line-height: 1;
  overflow: hidden;
}

.user-avatar-initials {
  line-height: 1;
}

.user-avatar-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

</style>
