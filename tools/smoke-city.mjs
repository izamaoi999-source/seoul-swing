// city.js Node 스모크 테스트 (브라우저 없이):
//  - canvas 2D 스텁으로 파사드/ground 질감 생성 경로 통과
//  - createCity가 예외 없이돌고 청크/충돌체/스폰/rayBox sane한지 검사
// Usage: node tools/smoke-city.mjs [seoul.json]
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// ---- canvas 2D 스텁 (document.createElement('canvas') 용) ----
const ctxStub = () => new Proxy({}, {
  get(_t, prop) {
    if (prop === 'addColorStop') return () => {};
    return typeof prop === 'string' ? (() => ({ addColorStop() {} })) : undefined;
  },
  set() { return true; },
});
globalThis.document = {
  createElement: () => ({
    width: 0,
    height: 0,
    getContext: ctxStub,
  }),
};

const THREE = await import('three');
const { createCity } = await import('../src/city.js');

const path = process.argv[2] || join(ROOT, 'public', 'data', 'seoul.json');
const seoul = JSON.parse(readFileSync(path, 'utf8'));
console.log(`data: ${path}`);
console.log(`buildings: ${seoul.buildings.length}, river: ${seoul.river.length}, bridges: ${seoul.bridges.length}`);

const scene = new THREE.Scene();
const t0 = Date.now();
const city = createCity(scene, seoul);
const dt = Date.now() - t0;

console.log(`createCity: ${dt}ms`);
console.log(`colliders: ${city.colliders.length}, swingTargets: ${city.swingTargets.length}`);
console.log(`spawn: ${city.spawn.toArray().map((v) => v.toFixed(1)).join(', ')}, spawnYaw: ${city.spawnYaw?.toFixed?.(2)}`);
console.log(`bounds: ${city.bounds}`);

// scene 트리 검사
let meshes = 0, tris = 0, nan = 0;
scene.traverse((o) => {
  if (!o.isMesh) return;
  meshes++;
  const g = o.geometry;
  if (g.index) tris += g.index.count / 3;
  else if (g.attributes.position) tris += g.attributes.position.count / 3;
  const pos = g.attributes.position?.array;
  if (pos) for (let i = 0; i < pos.length; i++) if (!Number.isFinite(pos[i])) { nan++; break; }
});
console.log(`meshes: ${meshes}, triangles: ~${Math.round(tris).toLocaleString()}, NaN geo: ${nan}`);

// rayBox 테스트: spawn에서 수평 8방향 + 수직
const dirs = [];
for (let i = 0; i < 8; i++) {
  const a = (i / 8) * Math.PI * 2;
  dirs.push(new THREE.Vector3(Math.sin(a), 0, Math.cos(a)));
}
dirs.push(new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 1, 0));
let hits = 0;
for (const d of dirs) {
  const r = city.rayBox(city.spawn.clone(), d, 200);
  if (r !== null) hits++;
}
console.log(`rayBox: ${hits}/10 방향에서 충돌체 히트`);

// rayBox 무한원점 테스트 (원점이 충돌체 내부여도 tmin=0 반환이어야 함)
const c0 = city.colliders[0];
if (c0) {
  const mid = c0.min.clone().add(c0.max).multiplyScalar(0.5);
  const r = city.rayBox(mid, new THREE.Vector3(1, 0, 0), 50);
  console.log(`rayBox 내부-origin 테스트: ${r} (기대: 0)`);
}

if (nan > 0) { console.error('FAIL: NaN geometry'); process.exit(1); }
if (!city.spawn || !Number.isFinite(city.spawnYaw)) { console.error('FAIL: spawn/yaw'); process.exit(1); }
console.log('SMOKE OK');