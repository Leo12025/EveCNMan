<template>
  <svg
    class="brand-logo"
    :class="{ 'brand-logo--glow': glow }"
    :width="size"
    :height="size"
    viewBox="0 0 64 64"
    role="img"
    :aria-label="label"
    xmlns="http://www.w3.org/2000/svg"
  >
    <defs>
      <linearGradient id="eveman-grad" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#5b8cff" />
        <stop offset="100%" stop-color="#8b5cf6" />
      </linearGradient>
      <linearGradient id="eveman-sheen" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#ffffff" stop-opacity="0.18" />
        <stop offset="100%" stop-color="#ffffff" stop-opacity="0" />
      </linearGradient>
    </defs>

    <!-- 徽章底：渐变圆角方章 + 内描边 + 顶部高光 -->
    <rect x="3" y="3" width="58" height="58" rx="16" fill="url(#eveman-grad)" />
    <rect x="3.5" y="3.5" width="57" height="57" rx="15.5" fill="none" stroke="#ffffff" stroke-opacity="0.22" stroke-width="1" />
    <path d="M19 4 H45 A16 16 0 0 1 61 20 V24 A24 24 0 0 0 3 24 V20 A16 16 0 0 1 19 4 Z" fill="url(#eveman-sheen)" />

    <!-- 星门主体：切角式 E -->
    <g fill="#ffffff">
      <polygon points="19,17 27,17 27,47 19,47" />
      <polygon points="19,17 46,17 42,25 19,25" />
      <polygon points="19,28.5 42,28.5 38,36.5 19,36.5" />
      <polygon points="19,39 46,39 42,47 19,47" />
    </g>

    <!-- 轨道星点 -->
    <circle cx="50" cy="13.5" r="3" fill="#5eead4" />
    <circle cx="51" cy="22" r="1.5" fill="#5eead4" fill-opacity="0.75" />
  </svg>
</template>

<script setup lang="ts">
withDefaults(
  defineProps<{
    size?: number | string;
    glow?: boolean;
    label?: string;
  }>(),
  {
    size: 36,
    glow: false,
    label: 'eveMan',
  },
);
</script>

<style scoped>
.brand-logo {
  display: block;
  flex-shrink: 0;
}
.brand-logo--glow {
  filter: drop-shadow(0 6px 14px rgba(91, 140, 255, 0.45));
}
</style>
