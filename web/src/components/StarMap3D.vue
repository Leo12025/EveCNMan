<template>
  <div ref="el" class="starmap-3d">
    <div ref="tip" class="map-tip" v-show="tipVisible" :style="{ left: tipX + 'px', top: tipY + 'px' }">
      <b>{{ tipData?.name }}</b> #{{ tipData?.id }}<br />
      安全 {{ Number(tipData?.security || 0).toFixed(1) }}
      <span v-if="tipData?.sovereignty?.ownerName" style="color:#a78bfa"> · {{ tipData.sovereignty.ownerName }}</span>
      <span v-if="tipData?.kind === 'constellation'" style="color:#818cf8"> · {{ tipData?.systemCount }} 星系</span>
      <span v-if="tipData?.boundary" style="color:#fbbf24"> · 跨星域边界</span>
    </div>
    <div class="map-legend">
      <template v-if="colorMode === 'owner'">
        <span><i :style="{ background: NO_SOV_COLOR }"></i>无主权</span>
        <span><i style="background:#60a5fa"></i>联盟势力（按 ID 区分）</span>
        <span><i style="background:#5eead4"></i>航线</span>
      </template>
      <template v-else>
        <span><i style="background:#4ade80"></i>高安</span>
        <span><i style="background:#fbbf24"></i>低安</span>
        <span><i style="background:#f87171"></i>00区</span>
        <span><i style="background:#5eead4"></i>航线</span>
      </template>
      <span class="muted">拖拽旋转 · 滚轮缩放 · 点击星系</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { MAP_THEME, NO_SOV_COLOR, ownerColorNum, secColorNum } from '../starmap/theme';

const props = defineProps<{
  nodes: any[];
  links: any[];
  highlightId?: number | null;
  routePath?: number[];
  colorMode?: 'security' | 'owner';
}>();
const emit = defineEmits<{ (e: 'node-click', id: number): void }>();

const el = ref<HTMLDivElement | null>(null);
const tip = ref<HTMLDivElement | null>(null);
const tipVisible = ref(false);
const tipX = ref(0);
const tipY = ref(0);
const tipData = ref<any>(null);

let renderer: THREE.WebGLRenderer | null = null;
let scene: THREE.Scene | null = null;
let camera: THREE.PerspectiveCamera | null = null;
let controls: OrbitControls | null = null;
let frame = 0;
let ro: ResizeObserver | null = null;
let nodePoints: THREE.Points | null = null;
let lineSeg: THREE.LineSegments | null = null;
let routeSeg: THREE.Line | null = null;
let stars: THREE.Points | null = null;
const nodeIds: number[] = [];
const nodePos = new Map<number, THREE.Vector3>();

function makeGlowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, 'rgba(255,255,255,0.8)');
  g.addColorStop(0.6, 'rgba(255,255,255,0.2)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
let glowTexture: THREE.Texture | null = null;

function buildStars() {
  if (!scene) return;
  if (stars) { scene.remove(stars); stars.geometry.dispose(); (stars.material as any).dispose(); }
  const arr: number[] = [];
  for (let i = 0; i < 900; i++) {
    arr.push((Math.random() - 0.5) * 10000, (Math.random() - 0.5) * 10000, (Math.random() - 0.5) * 10000);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
  const mat = new THREE.PointsMaterial({ color: 0x6b7db5, size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0.35 });
  stars = new THREE.Points(geo, mat);
  scene.add(stars);
}

function build() {
  if (!scene || !el.value) return;
  for (const obj of [nodePoints, lineSeg, routeSeg, (scene as any)._glow]) {
    if (obj) {
      scene.remove(obj);
      (obj as any).geometry?.dispose();
      (obj as any).material?.dispose();
    }
  }
  nodeIds.length = 0;
  nodePos.clear();
  const route = new Set(props.routePath || []);
  const routeEdges = new Set<string>();
  const rp = props.routePath || [];
  for (let i = 0; i < rp.length - 1; i++) routeEdges.add(`${rp[i]}-${rp[i + 1]}`);

  const positions: number[] = [];
  const colors: number[] = [];
  const glowColors: number[] = [];
  for (const n of props.nodes) {
    nodeIds.push(n.id);
    const onRoute = route.has(n.id);
    const c = new THREE.Color(
      n.id === props.highlightId ? MAP_THEME.highlight
        : onRoute ? MAP_THEME.accent
          : (n.boundary ? 0xfbbf24
            : (props.colorMode === 'owner'
              ? ownerColorNum(n.sovereignty?.ownerId)
              : secColorNum(n.security))),
    );
    positions.push(n.x, n.y, n.z);
    colors.push(c.r, c.g, c.b);
    glowColors.push(c.r, c.g, c.b);
    nodePos.set(n.id, new THREE.Vector3(n.x, n.y, n.z));
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));

  // 发光底层（软光斑）
  const glowGeo = new THREE.BufferGeometry();
  glowGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  glowGeo.setAttribute('color', new THREE.Float32BufferAttribute(glowColors, 3));
  const glowMat = new THREE.PointsMaterial({
    size: 34, map: glowTexture as any, vertexColors: true, sizeAttenuation: false,
    transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const glowPoints = new THREE.Points(glowGeo, glowMat);
  (scene as any)._glow = glowPoints;
  scene.add(glowPoints);

  // 实心核心点（用于射线拾取）
  const mat = new THREE.PointsMaterial({
    size: 11, vertexColors: true, sizeAttenuation: false,
    transparent: true, opacity: 1, depthWrite: true,
  });
  nodePoints = new THREE.Points(geo, mat);
  scene.add(nodePoints);

  if (props.nodes.length && camera && controls) {
    const box = new THREE.Box3().setFromPoints([...nodePos.values()]);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3()).length() || 400;
    controls.target.copy(center);
    camera.position.set(center.x, center.y, center.z + Math.max(size * 1.3, 500));
    controls.update();
    focusNode(props.highlightId);
  }

  const lp: number[] = [];
  for (const l of props.links) {
    const a = nodePos.get(l.source);
    const b = nodePos.get(l.target);
    if (!a || !b) continue;
    lp.push(a.x, a.y, a.z, b.x, b.y, b.z);
  }
  const lgeo = new THREE.BufferGeometry();
  lgeo.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3));
  lineSeg = new THREE.LineSegments(lgeo, new THREE.LineBasicMaterial({
    color: parseInt(MAP_THEME.link.slice(1), 16), transparent: true, opacity: 0.22,
  }));
  scene.add(lineSeg);

  // 航线高亮：沿 path 顺序绘制连续发光线
  const rpos: number[] = [];
  for (let i = 0; i < rp.length - 1; i++) {
    const a = nodePos.get(rp[i]);
    const b = nodePos.get(rp[i + 1]);
    if (a && b) rpos.push(a.x, a.y, a.z, b.x, b.y, b.z);
  }
  if (rpos.length) {
    const rgeo = new THREE.BufferGeometry();
    rgeo.setAttribute('position', new THREE.Float32BufferAttribute(rpos, 3));
    routeSeg = new THREE.LineSegments(rgeo, new THREE.LineBasicMaterial({
      color: parseInt(MAP_THEME.accent.slice(1), 16), linewidth: 2, transparent: true, opacity: 0.95,
    }));
    scene.add(routeSeg);
  }

}

/** 把相机对准指定星系/星座；供父组件通过 ref 调用 */
function focusNode(id: number | null) {
  if (id == null || !camera || !controls) return;
  const target = nodePos.get(id);
  if (!target) return;
  const distance = Math.max(camera.position.distanceTo(controls.target), 320);
  const direction = new THREE.Vector3().subVectors(camera.position, target).normalize();
  if (!Number.isFinite(direction.x) || direction.lengthSq() < 0.01) direction.set(0, 0, 1);
  controls.target.copy(target);
  camera.position.copy(target).addScaledVector(direction, distance);
  controls.update();
}
defineExpose({ focusNode });

function animate() {
  frame = requestAnimationFrame(animate);
  controls?.update();
  if (stars && scene) stars.rotation.y += 0.00005;
  renderer?.render(scene!, camera!);
}

function pick(event: MouseEvent) {
  if (!renderer || !camera || !nodePoints) return null;
  const rect = renderer.domElement.getBoundingClientRect();
  const mouse = new THREE.Vector2(
    ((event.clientX - rect.left) / rect.width) * 2 - 1,
    -((event.clientY - rect.top) / rect.height) * 2 + 1,
  );
  const ray = new THREE.Raycaster();
  ray.params.Points.threshold = 12;
  ray.setFromCamera(mouse, camera);
  const hits = ray.intersectObject(nodePoints);
  if (hits.length && hits[0].index != null) {
    const idx = hits[0].index;
    return { id: nodeIds[idx], data: props.nodes[idx] };
  }
  return null;
}
function onClick(e: MouseEvent) {
  const hit = pick(e);
  if (hit) emit('node-click', hit.id);
}
function onMove(e: MouseEvent) {
  const hit = pick(e);
  if (hit) {
    const rect = renderer!.domElement.getBoundingClientRect();
    tipData.value = hit.data;
    tipX.value = e.clientX - rect.left + 12;
    tipY.value = e.clientY - rect.top + 12;
    tipVisible.value = true;
    renderer!.domElement.style.cursor = 'pointer';
  } else {
    tipVisible.value = false;
    if (renderer) renderer.domElement.style.cursor = 'grab';
  }
}

onMounted(() => {
  if (!el.value) return;
  scene = new THREE.Scene();
  scene.background = new THREE.Color(MAP_THEME.bg);
  camera = new THREE.PerspectiveCamera(60, 1, 1, 30000);
  camera.position.set(0, 0, 1400);
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  el.value.appendChild(renderer.domElement);
  renderer.domElement.style.cursor = 'grab';
  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.rotateSpeed = 0.6;
  controls.zoomSpeed = 1.2;
  buildStars();
  glowTexture = makeGlowTexture();
  const grid = new THREE.GridHelper(2400, 24,
    parseInt(MAP_THEME.gridStrong.slice(1), 16), parseInt(MAP_THEME.grid.slice(1), 16));
  scene.add(grid);
  build();
  animate();
  ro = new ResizeObserver(() => { resize(); });
  ro.observe(el.value);
  renderer.domElement.addEventListener('click', onClick);
  renderer.domElement.addEventListener('mousemove', onMove);
  window.addEventListener('resize', resize);
});
function resize() {
  if (!el.value || !renderer || !camera) return;
  const w = el.value.clientWidth || 800;
  const h = el.value.clientHeight || 600;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
onBeforeUnmount(() => {
  cancelAnimationFrame(frame);
  window.removeEventListener('resize', resize);
  ro?.disconnect();
  if (renderer) {
    renderer.domElement.removeEventListener('click', onClick);
    renderer.domElement.removeEventListener('mousemove', onMove);
  }
  controls?.dispose();
  renderer?.dispose();
  glowTexture?.dispose();
  if (renderer?.domElement?.parentNode) renderer.domElement.parentNode.removeChild(renderer.domElement);
});
watch(() => [props.nodes, props.links, props.routePath, props.colorMode], build, { deep: true });
watch(() => props.highlightId, () => focusNode(props.highlightId));
</script>

<style scoped>
.starmap-3d { position:relative; width:100%; height:100%; min-height:60vh; background:#050914; }
.starmap-3d :deep(canvas) { display:block; }
.map-tip { position:absolute; z-index:5; pointer-events:none; background:rgba(10,18,38,.92); border:1px solid #243352; border-radius:8px; padding:6px 10px; font-size:11px; color:#c6cfe8; white-space:nowrap; }
.map-legend { position:absolute; bottom:12px; left:12px; z-index:5; display:flex; gap:12px; align-items:center; background:rgba(10,18,38,.8); border:1px solid #1b2740; border-radius:8px; padding:6px 10px; font-size:11px; color:#7d89a8; }
.map-legend span { display:flex; align-items:center; gap:4px; }
.map-legend i { width:8px; height:8px; border-radius:50%; display:inline-block; }
.muted { color:#5b6684; }
</style>
