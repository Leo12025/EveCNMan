<template>
  <el-dialog
    :model-value="modelValue"
    @update:model-value="$emit('update:modelValue', $event)"
    width="640px"
    top="12vh"
    class="global-search-dialog"
    :show-close="false"
    :close-on-click-modal="true"
    append-to-body
    @opened="onOpened"
    @closed="onClosed"
  >
    <template #header>
      <div class="gs-header">
        <el-icon><Search /></el-icon>
        <span>全局搜索</span>
        <span class="gs-hint">↑↓ 选择 · Enter 跳转 · Esc 关闭</span>
      </div>
    </template>

    <div class="gs-body" @keydown.down.prevent="move(1)" @keydown.up.prevent="move(-1)" @keydown.enter.prevent="choose(activeIndex)" @keydown.esc.prevent="$emit('update:modelValue', false)">
      <el-input
        ref="inputRef"
        v-model="keyword"
        size="large"
        clearable
        placeholder="搜索星系 / 星座 / 区域 / 物品 / 角色 / 军团 / 联盟，或输入数字 ID"
        @input="onInput"
      >
        <template #prefix><el-icon><Search /></el-icon></template>
      </el-input>

      <div v-if="loading" class="gs-state"><el-icon class="is-loading"><Loading /></el-icon> 搜索中…</div>
      <div v-else-if="keyword && !flatResults.length" class="gs-state">没有找到匹配结果</div>
      <div v-else-if="!keyword" class="gs-state gs-tip">输入关键词快速定位 EVE 实体与物品字典</div>

      <div v-else class="gs-results">
        <div v-for="group in groups" :key="group.type" class="gs-group">
          <div class="gs-group-title">{{ group.label }} <span class="gs-count">{{ group.items.length }}</span></div>
          <div
            v-for="item in group.items"
            :key="item.type + ':' + item.id"
            class="gs-item"
            :class="{ active: flatResults[activeIndex] && flatResults[activeIndex].type === item.type && flatResults[activeIndex].id === item.id }"
            @click="choose(flatResults.indexOf(item))"
            @mouseenter="activeIndex = flatResults.indexOf(item)"
          >
            <el-icon class="gs-item-icon"><component :is="iconFor(item.type)" /></el-icon>
            <span class="gs-item-name">{{ item.name }}</span>
            <span class="gs-item-id">#{{ item.id }}</span>
            <span class="gs-go"><el-icon><Right /></el-icon></span>
          </div>
        </div>
      </div>
    </div>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import {
  Search, Loading, Right, Location, Compass, Odometer, Box, User, OfficeBuilding, Grid,
  House, Document, Money, Coin, Trophy, Reading,
} from '@element-plus/icons-vue';
import { universeApi, searchApi } from '../api';

defineProps<{ modelValue: boolean }>();
const emit = defineEmits<{ 'update:modelValue': [value: boolean] }>();

const router = useRouter();
const inputRef = ref<any>(null);
const keyword = ref('');
const loading = ref(false);
const results = ref<Array<{ type: string; id: number; name: string; meta?: any }>>([]);
const activeIndex = ref(0);
let timer: any = null;
let seq = 0;

const TYPE_META: Record<string, { label: string; icon: any }> = {
  // EVE 静态字典（一期）
  system: { label: '星系', icon: Location },
  constellation: { label: '星座', icon: Compass },
  region: { label: '星域', icon: Odometer },
  type: { label: '物品 / 技能', icon: Box },
  character: { label: '角色', icon: User },
  corporation: { label: '军团', icon: OfficeBuilding },
  alliance: { label: '联盟', icon: Grid },
  // 应用数据（二期）
  member: { label: '成员', icon: User },
  org: { label: '组织', icon: OfficeBuilding },
  structure: { label: '建筑', icon: House },
  intel: { label: '情报记录', icon: Document },
  tax: { label: '税务', icon: Money },
  wallet: { label: '钱包流水', icon: Coin },
  killmail: { label: '击杀', icon: Trophy },
  skill: { label: '技能', icon: Reading },
};

const groups = computed(() => {
  const order = [
    'system', 'constellation', 'region', 'type', 'character', 'corporation', 'alliance',
    'member', 'org', 'structure', 'intel', 'tax', 'wallet', 'killmail', 'skill',
  ];
  return order
    .map((type) => ({ type, label: TYPE_META[type]?.label || type, items: results.value.filter((r) => r.type === type) }))
    .filter((g) => g.items.length);
});
const flatResults = computed(() => groups.value.flatMap((g) => g.items));

function iconFor(type: string) {
  return TYPE_META[type]?.icon || Box;
}

function onInput() {
  activeIndex.value = 0;
  if (timer) clearTimeout(timer);
  const kw = keyword.value.trim();
  if (!kw) { results.value = []; loading.value = false; return; }
  loading.value = true;
  const current = ++seq;
  timer = setTimeout(async () => {
    try {
      // 一期静态字典 + 二期应用数据并行搜索；任一失败不影响另一类结果
      const [dict, app] = await Promise.all([
        universeApi.globalSearch(kw, 8).catch(() => []),
        searchApi.app(kw, 5).catch(() => []),
      ]);
      const dictRows = Array.isArray(dict) ? dict : [];
      const appRows = Array.isArray(app) ? app : [];
      if (current === seq) results.value = [...(dictRows as any[]), ...(appRows as any[])];
    } catch {
      if (current === seq) results.value = [];
    } finally {
      if (current === seq) loading.value = false;
    }
  }, 220);
}

function move(delta: number) {
  const n = flatResults.value.length;
  if (!n) return;
  activeIndex.value = (activeIndex.value + delta + n) % n;
}

function choose(index: number) {
  const item = flatResults.value[index];
  if (!item) return;
  emit('update:modelValue', false);
  const id = Number(item.id);
  switch (item.type) {
    case 'system': router.push({ path: '/map', query: { systemId: String(id) } }); break;
    case 'constellation': router.push({ path: '/map', query: { constellationId: String(id) } }); break;
    case 'region': router.push({ path: '/map', query: { regionId: String(id) } }); break;
    case 'type': router.push({ path: '/items', query: { typeId: String(id) } }); break;
    case 'character':
    case 'member': router.push({ path: `/characters/${id}` }); break;
    case 'corporation':
    case 'alliance':
    case 'org': router.push({ path: '/orgs', query: { q: item.name } }); break;
    case 'structure': router.push({ path: '/structures', query: { q: item.name } }); break;
    case 'intel': router.push({ path: '/intel' }); break;
    case 'tax': router.push({ path: '/taxes' }); break;
    case 'wallet': router.push({ path: '/wallets', query: { q: item.name } }); break;
    case 'killmail': item.id ? router.push(`/killmails/${item.id}`) : router.push({ path: '/killboard', query: { q: item.name } }); break;
    case 'skill': router.push({ path: '/skills', query: { q: item.name } }); break;
    default: ElMessage.info(`暂无 ${item.type} 的跳转目标`);
  }
}

function onOpened() {
  keyword.value = '';
  results.value = [];
  activeIndex.value = 0;
  loading.value = false;
  nextTick(() => inputRef.value?.focus());
}
function onClosed() {
  if (timer) clearTimeout(timer);
  seq++;
}

function onKeydown(e: KeyboardEvent) {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    emit('update:modelValue', true);
  }
}

watch(() => inputRef.value, () => {});
onMounted(() => window.addEventListener('keydown', onKeydown));
onBeforeUnmount(() => { window.removeEventListener('keydown', onKeydown); if (timer) clearTimeout(timer); });
</script>

<style scoped>
.global-search-dialog :deep(.el-dialog__header) { padding: 14px 18px; border-bottom: 1px solid var(--border, #1e2942); margin-right: 0; }
.global-search-dialog :deep(.el-dialog__body) { padding: 14px 18px 18px; }
.gs-header { display: flex; align-items: center; gap: 8px; font-size: 15px; font-weight: 600; color: #c6cfe8; }
.gs-hint { margin-left: auto; font-size: 11px; font-weight: 400; color: #7d89a8; }
.gs-body { outline: none; }
.gs-state { padding: 28px 0; text-align: center; color: #7d89a8; font-size: 13px; }
.gs-tip { color: #5b6780; }
.gs-results { margin-top: 12px; max-height: 52vh; overflow-y: auto; }
.gs-group { margin-bottom: 10px; }
.gs-group-title { padding: 6px 4px; font-size: 11px; color: #7d89a8; text-transform: uppercase; letter-spacing: .5px; }
.gs-count { color: #5b6780; margin-left: 4px; }
.gs-item { display: flex; align-items: center; gap: 10px; padding: 9px 10px; border-radius: 8px; cursor: pointer; transition: background .15s; }
.gs-item:hover, .gs-item.active { background: #162746; }
.gs-item-icon { color: #5eead4; font-size: 15px; }
.gs-item-name { color: #c6cfe8; font-size: 13px; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gs-item-id { color: #5b6780; font-size: 11px; }
.gs-go { color: #5eead4; opacity: 0; }
.gs-item.active .gs-go, .gs-item:hover .gs-go { opacity: 1; }
</style>
