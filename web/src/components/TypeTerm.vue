<template>
  <el-tooltip placement="top" :show-after="150" effect="dark" :persistent="false" @before-show="load">
    <template #content>
      <div v-if="info" class="tt-card">
        <div class="tt-head">
          <EveImage category="types" :id="typeId" variation="icon" :size="32" round />
          <div class="tt-titles">
            <div class="tt-name">{{ info.name || label }}</div>
            <div class="tt-sub">{{ [info.categoryName, info.groupName].filter(Boolean).join(' · ') || '—' }}</div>
          </div>
        </div>
        <div class="tt-meta">ID {{ typeId }}<template v-if="Number(info.volume) > 0"> · 体积 {{ info.volume }} m³</template></div>
      </div>
      <span v-else>加载中…</span>
    </template>
    <span class="type-term">{{ label }}</span>
  </el-tooltip>
</template>

<script lang="ts">
// 模块级缓存：跨实例共享，同一物品只请求一次
const typeCache = new Map<number, any>();
const typePending = new Set<number>();
</script>

<script setup lang="ts">
import { computed, ref } from 'vue';
import EveImage from './EveImage.vue';
import { universeApi } from '../api';

const props = defineProps<{ typeId: number; label: string }>();

const loaded = ref<any>(null);
const info = computed(() => loaded.value || typeCache.get(props.typeId) || null);

function load() {
  if (loaded.value || typeCache.has(props.typeId)) {
    if (!loaded.value) loaded.value = typeCache.get(props.typeId);
    return;
  }
  if (typePending.has(props.typeId)) return;
  typePending.add(props.typeId);
  universeApi.typeDetail(props.typeId)
    .then((res: any) => {
      typeCache.set(props.typeId, res);
      loaded.value = res;
    })
    .catch(() => {})
    .finally(() => typePending.delete(props.typeId));
}
</script>

<style scoped>
.type-term { color: #7aa2ff; cursor: help; border-bottom: 1px dashed rgba(122, 162, 255, 0.5); }
</style>

<style>
.tt-card { min-width: 200px; max-width: 320px; }
.tt-head { display: flex; align-items: center; gap: 10px; }
.tt-titles { min-width: 0; }
.tt-name { font-weight: 600; font-size: 13px; color: #eef2ff; word-break: break-all; }
.tt-sub { font-size: 12px; color: #9fb0d0; margin-top: 2px; }
.tt-meta { margin-top: 8px; font-size: 12px; color: #7d89a8; }
</style>
