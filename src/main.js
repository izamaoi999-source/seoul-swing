import * as THREE from 'three';
import { Input, IS_TOUCH } from './input.js';
import { createCity } from './city.js';
import { createPlayerMesh, updateCharacterVisual, PLAYER } from './player.js';
import { WebController } from './web.js';

// ============================================
// 서울 웹 스윙 — 메인
// Three.js 씬 / 황혼 하늘 / 도시 / 플레이어 물리 /
// 3인칭 카메라 / 충돌해결 / HUD
// ============================================

const clamp = THREE.MathUtils.clamp;

// ---------- 렌더러 ----------
const app = document.getElementById('app');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, IS_TOUCH ? 1.5 : 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
app.appendChild(renderer.domElement);

// ---------- 씬 / 카메라 ----------
const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xc4dcf0, 300, 2400); // 낮안개: 밝은 하늘 톤, 시야 길게

const camera = new THREE.PerspectiveCamera(
  70,
  window.innerWidth / window.innerHeight,
  0.1,
  4500
);

// ---------- 낮 하늘 (정점 색 그라디언트돔) ----------
function makeSkyDome() {
  const R = 2200;
  const geo = new THREE.SphereGeometry(R, 32, 24);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);

  const top = new THREE.Color(0x2b6cd4);    // 꼭대기: 깊은 파랑
  const mid = new THREE.Color(0x6fa8e8);    // 중간: 밝은 파랑
  const low = new THREE.Color(0xa8cdf0);    // 아래: 옅은 파랑
  const horizon = new THREE.Color(0xe9f3fb); // 지평선: 뿌연 흰빛
  const c = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const t = pos.getY(i) / R; // -1..1
    if (t >= 0.3) {
      c.copy(mid).lerp(top, (t - 0.3) / 0.7);
    } else if (t >= 0) {
      c.copy(low).lerp(mid, t / 0.3);
    } else if (t >= -0.3) {
      c.copy(horizon).lerp(low, (t + 0.3) / 0.3);
    } else {
      c.copy(horizon);
    }
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  return new THREE.Mesh(
    geo,
    new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.BackSide,
      fog: false,
      depthWrite: false,
    })
  );
}
const skyDome = makeSkyDome();
scene.add(skyDome);

// ---------- 조명 (낮) ----------
scene.add(new THREE.HemisphereLight(0xcfe4ff, 0x8f8672, 0.9));

const sun = new THREE.DirectionalLight(0xfff3dc, 2.4);
sun.castShadow = true;
sun.shadow.mapSize.set(IS_TOUCH ? 1024 : 2048, IS_TOUCH ? 1024 : 2048);
Object.assign(sun.shadow.camera, {
  left: -350, right: 350, top: 350, bottom: -350, near: 50, far: 1500,
});
sun.shadow.camera.updateProjectionMatrix();
sun.shadow.bias = -0.0004;
scene.add(sun);
scene.add(sun.target);
const SUN_OFFSET = new THREE.Vector3(-420, 720, -260); // 높은 낮 태양

// ---------- 도시 / 플레이어 ----------
// 지도 데이터는 별도 애셋으로 분리 (번들 크기/캐싱)
const seoulResp = await fetch(new URL('data/seoul.json', document.baseURI));
if (!seoulResp.ok) throw new Error(`seoul.json 로드 실패: HTTP ${seoulResp.status}`);
const seoul = await seoulResp.json();
const city = createCity(scene, seoul);
const playerMesh = createPlayerMesh(scene);

const state = {
  pos: city.spawn.clone(),
  vel: new THREE.Vector3(),
  yaw: city.spawnYaw, // 처음엔 N서울타워 방향을 바라봄
  pitch: -0.08,
  onGround: true,
  attached: false,
  anchor: null,
};

const input = new Input(renderer.domElement);
const web = new WebController(scene, camera, city, state);

// ---------- HUD ----------
const overlay = document.getElementById('overlay');
const speedEl = document.getElementById('speed');
const crosshairEl = document.getElementById('crosshair');
const toastEl = document.getElementById('toast');
let toastTimer = 0;

function toast(msg) {
  toastEl.textContent = msg;
  toastEl.style.opacity = '1';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.style.opacity = '0';
  }, 1700);
}

input.onLockChange = (locked) => {
  overlay.classList.toggle('hidden', locked);
  if (!locked) web.release();
};
overlay.addEventListener('click', () => {
  if (input.touchMode) input.startTouch(); // 모바일: 포인터 락 없이 바로 시작
  else input.requestLock();
});
if (input.touchMode) {
  document.querySelector('#overlay .btn').textContent = '탭해서 시작';
}
web.onMiss = () => toast('거미줄이 빌딩을 못 맞혔어요! 조준선을 맞춰보세요');

function resetPlayer() {
  if (demoMode) setDemo(false);
  state.pos.copy(city.spawn);
  state.vel.set(0, 0, 0);
  state.yaw = city.spawnYaw;
  state.pitch = -0.08;
  web.release();
  toast('리셋 완료!');
}

// ---------- 자동 데모 (투어 플라이) ----------
// 플레이 안 하고 도시를 돌아다니고 싶을 때: waypoint 루트를 따라
// 자동으로 비행 (고스트 모드 — 충돌/중력 무시, 조종 입력 무시)
// 경유지는 실제 좌표 기반: 시청 → 남산타워 → 회현 → 한강 수면 → 도심 순환
const DEMO_SPEED = 28; // m/s (~100 km/h)
const DEMO_ROUTE = [
  [-1475, 95, -3703],  // 시청 광장
  [-601, 135, -2068],  // 남산 + N서울타워
  [-900, 85, -800],    // 회현/충무로
  [-1500, 60, 1200],   // 한강 서안 (여의도 근처)
  [-383, 45, 2171],    // 한강 수면 초저공 — OSM 하천 중심선 점
  [356, 50, 1706],     // 한강 중단
  [1502, 65, 631],     // 한강 동단 (잠실 방면)
  [2470, 80, -552],    // 한강 북동 여유
  [1200, 140, -1200],  // 도심 (종로 일대) — 고층 회피용 상승
];
let demoMode = false;
let demoIdx = 0;

function setDemo(on) {
  if (demoMode === on) return;
  demoMode = on;
  const btn = document.getElementById('btn-demo');
  if (btn) btn.classList.toggle('active', on);
  if (on) {
    web.release();
    state.vel.set(0, 0, 0);
    // 현재 위치에서 가장 가까운 경유점으로 시작
    let bestD = Infinity;
    for (let i = 0; i < DEMO_ROUTE.length; i++) {
      const d = Math.hypot(
        DEMO_ROUTE[i][0] - state.pos.x,
        DEMO_ROUTE[i][2] - state.pos.z
      );
      if (d < bestD) { bestD = d; demoIdx = i; }
    }
    toast('🎥 자동 데모 — 🎥 버튼(또는 T)으로 해제');
  } else {
    toast('데모 종료 — 자유 플레이!');
  }
}

const _demoTarget = new THREE.Vector3();
const _demoDir = new THREE.Vector3();

function updateDemo(dt) {
  const wp = DEMO_ROUTE[demoIdx];
  _demoTarget.set(wp[0], wp[1], wp[2]);
  _demoDir.copy(_demoTarget).sub(state.pos);
  if (_demoDir.length() < 170) {
    // 경유점 도달 → 다음으로 (루프)
    demoIdx = (demoIdx + 1) % DEMO_ROUTE.length;
    _demoTarget.set(DEMO_ROUTE[demoIdx][0], DEMO_ROUTE[demoIdx][1], DEMO_ROUTE[demoIdx][2]);
    _demoDir.copy(_demoTarget).sub(state.pos);
  }
  _demoDir.normalize().multiplyScalar(DEMO_SPEED);
  state.vel.x = dampTo(state.vel.x, _demoDir.x, 40, dt);
  state.vel.y = dampTo(state.vel.y, _demoDir.y, 40, dt);
  state.vel.z = dampTo(state.vel.z, _demoDir.z, 40, dt);
  state.pos.addScaledVector(state.vel, dt);
  state.pos.y = clamp(state.pos.y, 8, 600);
  state.onGround = false;
  state.attached = false;

  // 이동 방향으로 고개 돌리기 + 약간 아래를 보는 시점
  const hs = Math.hypot(state.vel.x, state.vel.z);
  if (hs > 3) {
    const ty = Math.atan2(state.vel.x, state.vel.z);
    let diff = ty - state.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    state.yaw += diff * Math.min(1, dt * 2.5);
  }
  state.pitch += (-0.12 - state.pitch) * Math.min(1, dt * 2);
}

// ---------- 임시 벡터 (매 프레임 alloc 방지) ----------
const _f = new THREE.Vector3();
const _r = new THREE.Vector3();
const _c = new THREE.Vector3();
const _h = new THREE.Vector3();
const _l = new THREE.Vector3();
const _bn = new THREE.Vector3();
const _aim = new THREE.Vector3();

/** 가속도 제한 선형 보간 */
function dampTo(v, target, accel, dt) {
  return v + clamp(target - v, -accel * dt, accel * dt);
}

// ---------- 충돌 해결 (구 vs AABB + ground) ----------
function resolveCollisions() {
  const r = PLAYER.radius;
  const center = _c.copy(state.pos);
  center.y += PLAYER.centerOffset;
  let grounded = false;

  for (const b of city.colliders) {
    // 빠른 rejecting
    if (center.x < b.min.x - r || center.x > b.max.x + r) continue;
    if (center.y < b.min.y - r || center.y > b.max.y + r) continue;
    if (center.z < b.min.z - r || center.z > b.max.z + r) continue;

    // AABB 위 가장 가까운 점
    const cx = clamp(center.x, b.min.x, b.max.x);
    const cy = clamp(center.y, b.min.y, b.max.y);
    const cz = clamp(center.z, b.min.z, b.max.z);
    const dx = center.x - cx;
    const dy = center.y - cy;
    const dz = center.z - cz;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 >= r * r) continue;

    if (d2 > 1e-9) {
      // 겹침: 침입 깊이만큼 밀어내고, 표면으로 향하는 속도 제거
      const d = Math.sqrt(d2);
      const nx = dx / d, ny = dy / d, nz = dz / d;
      const push = r - d;
      center.x += nx * push;
      center.y += ny * push;
      center.z += nz * push;
      const vn = state.vel.x * nx + state.vel.y * ny + state.vel.z * nz;
      if (vn < 0) {
        state.vel.x -= nx * vn;
        state.vel.y -= ny * vn;
        state.vel.z -= nz * vn;
      }
      if (ny > 0.55) grounded = true; // 위로 밀어냄 → 서 있는 것
    } else {
      // 구 중심이 AABB 내부: 최소 관통축으로 탈출
      const ex = Math.min(center.x - b.min.x, b.max.x - center.x);
      const ey = Math.min(center.y - b.min.y, b.max.y - center.y);
      const ez = Math.min(center.z - b.min.z, b.max.z - center.z);
      if (ey <= ex && ey <= ez) {
        if (center.y > (b.min.y + b.max.y) / 2) {
          center.y = b.max.y + r;
          grounded = true;
        } else {
          center.y = b.min.y - r;
        }
        state.vel.y = 0;
      } else if (ex <= ez) {
        center.x =
          center.x > (b.min.x + b.max.x) / 2 ? b.max.x + r : b.min.x - r;
        state.vel.x = 0;
      } else {
        center.z =
          center.z > (b.min.z + b.max.z) / 2 ? b.max.z + r : b.min.z - r;
        state.vel.z = 0;
      }
    }
  }

  state.pos.set(center.x, center.y - PLAYER.centerOffset, center.z);

  // ground
  if (state.pos.y < 0) {
    state.pos.y = 0;
    if (state.vel.y < 0) state.vel.y = 0;
    grounded = true;
  }
  // 세계 경계 (도시 데이터 extent 기반)
  const B = city.bounds;
  if (state.pos.x > B) { state.pos.x = B; state.vel.x = Math.min(0, state.vel.x); }
  if (state.pos.x < -B) { state.pos.x = -B; state.vel.x = Math.max(0, state.vel.x); }
  if (state.pos.z > B) { state.pos.z = B; state.vel.z = Math.min(0, state.vel.z); }
  if (state.pos.z < -B) { state.pos.z = -B; state.vel.z = Math.max(0, state.vel.z); }
  if (state.pos.y > 620) {
    state.pos.y = 620;
    if (state.vel.y > 0) state.vel.y = 0;
  }

  return grounded;
}

// ---------- 메인 루프 ----------
const clock = new THREE.Clock();

renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.05);
  const time = clock.elapsedTime;

  if (input.locked) {
    if (input.demoPressed) setDemo(!demoMode);
    if (input.resetPressed) resetPlayer();

    if (demoMode) {
      // --- 자동 데모: 투어 루트 비행 (조종 입력 무시) ---
      updateDemo(dt);
    } else {
      // --- 거미줄 입력 ---
      if (input.webPressed) web.tryAttach();
      if (input.webReleased) web.release();
      if (input.wheelDelta) web.adjustLength(input.wheelDelta * 5);

      state.attached = !!web.anchor;
      state.anchor = web.anchor;

      // --- 이동 (카메라 기준 방향; 키보드 + 터치 조이스틱 통합) ---
      _f.set(Math.sin(state.yaw), 0, Math.cos(state.yaw));
      _r.set(Math.cos(state.yaw), 0, -Math.sin(state.yaw));
      const mv = input.getMove(); // x: 오른쪽+, y: 앞+
      let mx = _f.x * mv.y + _r.x * mv.x;
      let mz = _f.z * mv.y + _r.z * mv.x;
      const ml = Math.hypot(mx, mz);
      if (ml > 0) { mx /= ml; mz /= ml; }

      if (state.onGround && !state.attached) {
        // 지면 달리기
        state.vel.x = dampTo(state.vel.x, mx * PLAYER.runSpeed, PLAYER.runAccel, dt);
        state.vel.z = dampTo(state.vel.z, mz * PLAYER.runSpeed, PLAYER.runAccel, dt);
        if (ml === 0) {
          const f = Math.max(0, 1 - 9 * dt);
          state.vel.x *= f;
          state.vel.z *= f;
        }
        if (input.isDown('Space')) {
          state.vel.y = PLAYER.jumpSpeed;
          state.onGround = false;
        }
      } else {
        // 공중 제어 (약하게)
        if (ml > 0) {
          state.vel.x += mx * PLAYER.airAccel * dt;
          state.vel.z += mz * PLAYER.airAccel * dt;
        }
      }

      // --- 중력 + integrate ---
      state.vel.y -= PLAYER.gravity * dt;
      if (state.vel.y < -60) state.vel.y = -60;
      state.pos.addScaledVector(state.vel, dt);

      // --- 거미줄 제약 ---
      web.applySwing(dt);

      // --- 충돌 ---
      state.onGround = resolveCollisions();
    }
  }

  // --- 카메라 (마우스 시점) ---
  state.yaw -= input.mouse.dx * 0.0022;
  state.pitch = clamp(state.pitch - input.mouse.dy * 0.0022, -1.25, 1.35);

  _h.copy(state.pos);
  _h.y += 1.7; // 머리 높이
  _l.set(
    Math.sin(state.yaw) * Math.cos(state.pitch),
    Math.sin(state.pitch),
    Math.cos(state.yaw) * Math.cos(state.pitch)
  );

  // 3인칭 boom: 빌딩에 막히면 당겨옴 (AABB 그리드 레이 테스트 — 저비용)
  let boomDist = 9;
  _bn.copy(_l).negate();
  const boomHit = city.rayBox(_h, _bn, 9.5);
  if (boomHit !== null) boomDist = Math.max(1.4, boomHit - 0.4);
  camera.position.copy(_h).addScaledVector(_l, -boomDist);
  if (camera.position.y < 0.5) camera.position.y = 0.5;
  camera.lookAt(_h.x + _l.x * 8, _h.y + _l.y * 8, _h.z + _l.z * 8);

  // 속도에 따른 FOV 킥 (스피드감)
  const sp = state.vel.length();
  camera.fov += (70 + Math.min(20, sp * 0.32) - camera.fov) * Math.min(1, dt * 4);
  camera.updateProjectionMatrix();

  // --- 캐릭터 / 거미줄 mesh ---
  _aim.copy(_h).addScaledVector(_l, 10);
  updateCharacterVisual(playerMesh, state, _aim, dt, time);
  web.updateVisuals(dt);

  // --- 하늘돔은 카메라를 따라옴 (세계가 넓어져도 항상 감쌈) ---
  skyDome.position.copy(camera.position);

  // --- 태양 그림자가 플레이어를 따라다님 ---
  sun.position.copy(state.pos).add(SUN_OFFSET);
  sun.target.position.copy(state.pos);

  // --- HUD ---
  speedEl.innerHTML = `${Math.round(sp * 3.6)} <small>km/h</small>`;
  crosshairEl.classList.toggle('anchored', state.attached);

  input.endFrame();
  renderer.render(scene, camera);
});

// ---------- 리사이즈 ----------
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});