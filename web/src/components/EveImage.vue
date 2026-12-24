<template>
  <span v-if="broken || !id" class="eve-img-fallback" :class="{ round }" :style="{ width: `${size}px`, height: `${size}px` }" />
  <img
    v-else
    :src="src"
    :alt="alt"
    :style="{ width: `${size}px`, height: `${size}px` }"
    :class="['eve-img', { round }]"
    loading="lazy"
    @error="broken = true"
  />
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';

const props = withDefaults(defineProps<{
  category: 'characters' | 'corporations' | 'alliances' | 'types';
  id?: number | string | null;
  variation: 'portrait' | 'logo' | 'icon' | 'render';
  size?: number;
  alt?: string;
  round?: boolean;
}>(), {
  size: 64,
  alt: '',
  round: false,
});

const broken = ref(false);
const src = computed(() => props.id
  ? `/api/images/${props.category}/${props.id}/${props.variation}?size=${props.size}`
  : '');

watch(src, () => { broken.value = false; });
</script>

<style scoped>
.eve-img {
  display: block;
  object-fit: contain;
  flex-shrink: 0;
}
.eve-img.round,
.eve-img-fallback.round {
  border-radius: 6px;
}
.eve-img-fallback {
  display: inline-block;
  flex-shrink: 0;
  border-radius: 6px;
  background: linear-gradient(135deg, #1b2440, #10182e);
  border: 1px solid rgba(255, 255, 255, 0.08);
}
</style>
