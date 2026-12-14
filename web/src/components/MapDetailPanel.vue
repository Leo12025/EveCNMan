<template>
  <div class="detail-panel">
    <div v-if="!selected" class="detail-empty">
      <el-empty description="点击星系查看星门目的地与航线" :image-size="70" />
    </div>
    <template v-else>
      <div class="detail-head">
        <div>
          <div class="detail-title">{{ selected.name }} <span class="muted">#{{ selected.id }}</span></div>
          <div class="hint">{{ regionName }} / {{ constellationName }}</div>
        </div>
        <el-tag :type="secTagType(selected.security)" size="small" effect="dark">{{ selected.security.toFixed(1) }}</el-tag>
      </div>

      <el-descriptions :column="1" border size="small" class="detail-desc">
        <el-descriptions-item label="主权">
          <span v-if="detail?.sovereignty?.ownerName || selected.sovereignty?.ownerName">
            {{ detail?.sovereignty?.ownerName || selected.sovereignty?.ownerName }}
          </span>
          <span v-else class="muted">无主权 / 未占领</span>
        </el-descriptions-item>
        <el-descriptions-item label="活动">
          <span v-if="detail?.activity">舰船击杀 {{ detail.activity.shipKills }} · 胶囊 {{ detail.activity.podKills }} · 跃迁 {{ detail.activity.jumps }}</span>
          <span v-else class="muted">—</span>
        </el-descriptions-item>
      </el-descriptions>

      <div class="box">
        <div class="box-title">星门目的地 <span class="muted">({{ detail?.stargates?.length || 0 }})</span></div>
        <div class="hint">点击目的地跳转到对应星系。</div>
        <div v-if="detail?.stargates?.length" class="list">
          <div v-for="g in detail.stargates" :key="g.stargateId" class="row">
            <span class="muted">星门 {{ g.stargateId }}</span>
            <span class="arrow">→</span>
            <span class="link" @click="emit('jump', g.destinationSystemId)">{{ g.destinationName }}</span>
          </div>
        </div>
        <el-empty v-else description="该星系无星门" :image-size="36" />
      </div>

      <div class="box">
        <div class="box-title">航线规划</div>
        <div class="route-form">
          <el-input :model-value="routeFrom" size="small" readonly style="width:120px" />
          <el-input :model-value="routeTo" size="small" placeholder="终点星系ID" style="width:120px" @update:model-value="(v: string) => emit('update:routeTo', v)" @keyup.enter="emit('plan')" />
          <el-button size="small" type="primary" :loading="routing" @click="emit('plan')">规划</el-button>
        </div>
        <div v-if="routeResult.length" class="list">
          <div v-for="(id, i) in routeResult" :key="id" class="row">
            <span class="muted">{{ i + 1 }}.</span>
            <span class="link" @click="emit('jump', id)">{{ routeNames[id] || id }}</span>
          </div>
        </div>
        <el-empty v-else-if="routeSearched" description="未找到航线" :image-size="36" />
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
defineProps<{
  selected: any;
  detail: any;
  regionName: string;
  constellationName: string;
  routeFrom: string;
  routeTo: string;
  routing: boolean;
  routeResult: number[];
  routeSearched: boolean;
  routeNames: Record<number, string>;
}>();
const emit = defineEmits<{
  (e: 'jump', id: number): void;
  (e: 'plan'): void;
  (e: 'update:routeTo', v: string): void;
}>();
function secTagType(sec: number) { return sec >= 0.5 ? 'success' : sec >= 0.1 ? 'warning' : 'danger'; }
</script>

<style scoped>
.detail-panel { color:#c6cfe8; }
.detail-empty { display:flex; align-items:center; justify-content:center; min-height:260px; }
.detail-head { display:flex; justify-content:space-between; align-items:flex-start; gap:8px; margin-bottom:14px; }
.detail-title { font-size:16px; font-weight:600; color:#eef2ff; }
.detail-desc { margin-bottom:16px; --el-descriptions-item-bordered-label-background:#111c36; --el-descriptions-table-border-color:#1b2740; }
.box { margin-top:16px; padding-top:14px; border-top:1px solid #1b2740; }
.box-title { font-size:13px; font-weight:600; color:#eef2ff; margin-bottom:6px; }
.hint { font-size:11px; color:#7d89a8; }
.muted { color:#7d89a8; font-size:11px; }
.list { margin-top:10px; max-height:240px; overflow:auto; background:#070c1a; border-radius:8px; padding:6px 10px; }
.row { display:flex; align-items:center; gap:8px; padding:5px 0; font-size:12px; border-bottom:1px solid #15203a; }
.arrow { color:#5eead4; }
.link { color:#5eead4; cursor:pointer; font-weight:600; }
.link:hover { text-decoration:underline; }
.route-form { display:flex; gap:6px; margin:10px 0; }
</style>
