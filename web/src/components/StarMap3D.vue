<template>
  <div ref="el" class="starmap-3d"></div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { MAP_THEME, secColorNum } from '../starmap/theme';

const props = defineProps<{
  nodes: any[];
  links: any[];
  highlightId?: number | null;
}>();
const emit = defineEmits<{ (e: 'node-click', id: number): void }>();

const el = ref<HTMLDivElement | null>(null);
let renderer: THREE.WebGLRenderer | null = null;
let scene: THREE.Scene | null = null;
let camera: THREE.PerspectiveCamera | null = null;
let controls: OrbitControls | null = null;
let frame = 0;
let nodePoints: THREE.Points | null = null;
let lineSeg: THREE.LineSegments | null = null;
const nodeIds: number[] = [];
const nodePos = new Map<number, THREE.Vector3>();

const secColor = secColorNum;

function build() {
  if (!scene || !el.value) return;
  if (nodePoints) { scene.remove(nodePoints); nodePoints.geometry.dispose(); (nodePoints.material as any).dispose(); }
  if (lineSeg) { scene.remove(lineSeg); lineSeg.geometry.dispose(); (lineSeg.material as any).dispose(); }
  nodeIds.length = 0;
  nodePos.clear();

  const positions: number[] = [];
  const colors: number[] = [];
  for (const n of props.nodes) {
    nodeIds.push(n.id);
    const c = new THREE.Color(n.id === props.highlightId ? MAP_THEME.highlight : secColor(n.security));
    positions.push(n.x, n.y, n.z);
    colors.push(c.r, c.g, c.b);
    nodePos.set(n.id, new THREE.Vector3(n.x, n.y, n.z));
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const mat = new THREE.PointsMaterial({ size: 10, vertexColors: true, sizeAttenuation: false });
  nodePoints = new THREE.Points(geo, mat);
  scene.add(nodePoints);

  // 相机自动对准节点包围盒中心，确保下钻后的局部区域可见
  if (props.nodes.length && camera && controls) {
    const box = new THREE.Box3().setFromPoints([...nodePos.values()]);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3()).length() || 400;
    controls.target.copy(center);
    camera.position.set(center.x, center.y, center.z + Math.max(size * 0.9, 300));
    controls.update();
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
  lineSeg = new THREE.LineSegments(lgeo, new THREE.LineBasicMaterial({ color: parseInt(MAP_THEME.link.slice(1), 16), transparent: true, opacity: 0.28 }));
  scene.add(lineSeg);
}

function animate() {
  frame = requestAnimationFrame(animate);
  controls?.update();
  renderer?.render(scene!, camera!);
}

function onClick(e: MouseEvent) {
  if (!renderer || !camera || !nodePoints) return;
  const rect = renderer.domElement.getBoundingClientRect();
  const mouse = new THREE.Vector2(
    ((e.clientX - rect.left) / rect.width) * 2 - 1,
    -((e.clientY - rect.top) / rect.height) * 2 + 1,
  );
  const ray = new THREE.Raycaster();
  ray.params.Points.threshold = 8;
  ray.setFromCamera(mouse, camera);
  const hits = ray.intersectObject(nodePoints);
  if (hits.length && hits[0].index != null) emit('node-click', nodeIds[hits[0].index]);
}

onMounted(() => {
  if (!el.value) return;
  scene = new THREE.Scene();
  scene.background = new THREE.Color(MAP_THEME.bg);
  camera = new THREE.PerspectiveCamera(60, 1, 1, 20000);
  camera.position.set(0, 0, 1400);
  renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  el.value.appendChild(renderer.domElement);
  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  const grid = new THREE.GridHelper(2000, 20, parseInt(MAP_THEME.gridStrong.slice(1), 16), parseInt(MAP_THEME.grid.slice(1), 16));
  scene.add(grid);
  renderer.domElement.addEventListener('click', onClick);
  resize();
  window.addEventListener('resize', resize);
  build();
  animate();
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
  renderer?.domElement.removeEventListener('click', onClick);
  controls?.dispose();
  renderer?.dispose();
  if (renderer?.domElement?.parentNode) renderer.domElement.parentNode.removeChild(renderer.domElement);
});
watch(() => [props.nodes, props.links, props.highlightId], build, { deep: true });
</script>

<style scoped>
.starmap-3d { width: 100%; height: 100%; min-height: 60vh; background: #050914; }
.starmap-3d :deep(canvas) { display: block; }
</style>
