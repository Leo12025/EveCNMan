<template>
  <div>
    <div class="panel">
      <div class="toolbar">
        <div>
          <div class="title">国服官网公告</div>
          <div class="hint">服务启动或公告库为空时自动同步一次，之后每天 04:10 更新；也可手动触发。点击标题跳转官网原文。</div>
        </div>
        <div class="toolbar-right">
          <el-button v-if="store.isAdmin" size="small" type="primary" plain :loading="syncing" @click="doSync">立即同步</el-button>
        </div>
      </div>

      <el-table v-if="items.length || loading" :data="items" size="small" style="width: 100%" v-loading="loading">
        <el-table-column label="标题" min-width="260">
          <template #default="{ row }">
            <a v-if="row.url" :href="row.url" target="_blank" rel="noopener noreferrer" class="news-link">{{ row.title }}</a>
            <span v-else>{{ row.title }}</span>
          </template>
        </el-table-column>
        <el-table-column label="分类" width="100">
          <template #default="{ row }">
            <el-tag v-if="row.kind" size="small">{{ row.kind }}</el-tag>
            <span v-else>-</span>
          </template>
        </el-table-column>
        <el-table-column prop="summary" label="摘要" min-width="300" show-overflow-tooltip />
        <el-table-column label="日期" width="120">
          <template #default="{ row }">{{ formatDate(row.occurredAt) }}</template>
        </el-table-column>
      </el-table>

      <el-empty v-if="!items.length && !loading" description="暂无公告，同步后将自动显示">
        <el-button v-if="store.isAdmin" size="small" type="primary" plain :loading="syncing" @click="doSync">立即同步</el-button>
      </el-empty>

      <el-pagination
        v-if="total > pageSize"
        :total="total"
        :page-size="pageSize"
        layout="total, prev, pager, next"
        class="pager"
        @current-change="onPage"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { ElMessage } from 'element-plus';
import { newsApi } from '../api';
import { useUserStore } from '../stores/user';

const store = useUserStore();
const items = ref<any[]>([]);
const total = ref(0);
const page = ref(1);
const pageSize = 20;
const loading = ref(false);
const syncing = ref(false);

async function load() {
  loading.value = true;
  try {
    const { data } = await newsApi.list(page.value, pageSize);
    items.value = data.items || [];
    total.value = data.total || 0;
  } finally {
    loading.value = false;
  }
}

function onPage(p: number) {
  page.value = p;
  void load();
}

async function doSync() {
  syncing.value = true;
  try {
    const { data } = await newsApi.sync();
    ElMessage.success(`同步完成：列表 ${data.listed} 条，新增 ${data.added} 条`);
    page.value = 1;
    await load();
  } finally {
    syncing.value = false;
  }
}

function formatDate(v: string | null) {
  if (!v) return '-';
  return new Date(v).toLocaleDateString('zh-CN');
}

onMounted(load);
</script>

<style scoped>
.panel { padding: 12px; }
.toolbar { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 12px; }
.title { font-size: 16px; font-weight: 600; }
.hint { font-size: 12px; color: var(--el-text-color-secondary); margin-top: 4px; }
.toolbar-right { display: flex; gap: 8px; }
.pager { margin-top: 12px; justify-content: flex-end; }
.news-link { color: var(--el-color-primary); text-decoration: none; }
.news-link:hover { text-decoration: underline; }
</style>
