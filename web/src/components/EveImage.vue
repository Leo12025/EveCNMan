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

// 直走 EVE CDN，优先 ESI 官方推荐图源 images.evetech.net：
// - types（物品/舰船）：国服/世服 ID 一致，主源官方，失败回退国服图床；
// - characters/corporations/alliances：国服与世服 ID 不同，官方 image server 无国服 tenant，
//   用国服 ID 请求官方只会返回默认占位图（已验证），只能走第三方国服图床，无回退。
//   （网易官方 images.evepc.163.com 域名已失效，不可用。）
// CDN 仅支持标准尺寸 [32,64,128,256,512,1024]，非标准 size 会 400/404；请求时归一化到最近
// 标准尺寸（向上取整保证清晰），显示尺寸仍由 CSS 用 props.size 控制（缩放渲染）。
const STD_SIZES = [32, 64, 128, 256, 512, 1024];
function cdnSize(size: number): number {
  for (const s of STD_SIZES) if (size <= s) return s;
  return STD_SIZES[STD_SIZES.length - 1];
}
const OFFICIAL = 'images.evetech.net';
const CEVE = 'images.ceve-market.org';
const broken = ref(false);
const useFallback = ref(false);
const isType = computed(() => props.category === 'types');
// types 主源官方（ESI 推荐），失败回退国服图床；其他类别只能走国服图床，无回退
const primaryHost = computed(() => (isType.value ? OFFICIAL : CEVE));
const fallbackHost = computed(() => (isType.value ? CEVE : ''));
const reqSize = computed(() => cdnSize(props.size));
const buildUrl = (host: string) => `https://${host}/${props.category}/${props.id}/${props.variation}?size=${reqSize.value}`;
const primaryUrl = computed(() => (props.id ? buildUrl(primaryHost.value) : ''));
const fallbackUrl = computed(() => (props.id && fallbackHost.value ? buildUrl(fallbackHost.value) : ''));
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
