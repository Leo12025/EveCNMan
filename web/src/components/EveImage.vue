<template>
  <span v-if="broken || !id" class="eve-img-fallback" :class="{ round }" :style="{ width: `${size}px`, height: `${size}px` }" />
  <img
    v-else
    :src="src"
    :alt="alt"
    :style="{ width: `${size}px`, height: `${size}px` }"
    :class="['eve-img', { round }]"
    loading="lazy"
    referrerpolicy="no-referrer"
    @error="onError"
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

// 直走 EVE 国服 CDN：国服角色/军团/联盟与世服 ID 不同，必须用 images.ceve-market.org；
// types 类图标/渲染国服与世服 ID 一致，CDN 缺图时回退官方 Image Server。CDN 接受任意 size。
const broken = ref(false);
const useFallback = ref(false);
const primaryUrl = computed(() => props.id
  ? `https://images.ceve-market.org/${props.category}/${props.id}/${props.variation}?size=${props.size}`
  : '');
const fallbackUrl = computed(() => (props.id && props.category === 'types')
  ? `https://images.evetech.net/${props.category}/${props.id}/${props.variation}?size=${props.size}`
  : '');
const src = computed(() => (useFallback.value ? fallbackUrl.value : primaryUrl.value));

function onError() {
  if (!useFallback.value && fallbackUrl.value) useFallback.value = true;
  else broken.value = true;
}

watch(primaryUrl, () => { broken.value = false; useFallback.value = false; });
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
