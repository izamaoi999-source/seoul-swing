import * as THREE from 'three';

// ============================================
// 실제 서울 지도 (OpenStreetMap) 기반 도시
//  - OSM 건물 윤곽 → 체커(1km) 청크로 병합된 3D 메시
//  - 파사드 질감은 UV 반복으로 벽에 입힘 (창문 크기 일정)
//  - 한강 물 polygon(여의도 등 섬은 hole) / 다리 리본 / 남산+N서울타워(실제 좌표)
//  - 반출: 충돌체(AABB) 목록, 거미줄 레이캐스트 대상 목록, 레이-상자 테스트, 스폰
//  © OpenStreetMap contributors (ODbL)
// ============================================

const CHUNK = 1000; // 청크 크기 (frustum culling / 레이캐스트 단위)

function makeAABB(minX, minY, minZ, maxX, maxY, maxZ) {
  return {
    min: new THREE.Vector3(minX, minY, minZ),
    max: new THREE.Vector3(maxX, maxY, maxZ),
  };
}

// ---------- 파사드 질감 (외벽 + 불켜진 창문 발광) ----------
function makeFacadeVariant(baseColor, cols, rows, litProb) {
  const W = 256, H = 512;
  const albC = document.createElement('canvas');
  albC.width = W; albC.height = H;
  const emiC = document.createElement('canvas');
  emiC.width = W; emiC.height = H;
  const a = albC.getContext('2d');
  const e = emiC.getContext('2d');

  a.fillStyle = baseColor;
  a.fillRect(0, 0, W, H);
  e.fillStyle = '#000000';
  e.fillRect(0, 0, W, H);

  a.strokeStyle = 'rgba(0,0,0,0.25)';
  a.lineWidth = 2;
  for (let r = 1; r < rows; r++) {
    const y = (r / rows) * H;
    a.beginPath(); a.moveTo(0, y); a.lineTo(W, y); a.stroke();
  }

  const cw = W / cols, ch = H / rows;
  const padX = cw * 0.24, padY = ch * 0.28;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = c * cw + padX;
      const y = r * ch + padY;
      const w = cw - padX * 2;
      const h = ch - padY * 2;
      const lit = Math.random() < litProb;
      a.fillStyle = lit ? '#ffd98a' : '#141a28';
      a.fillRect(x, y, w, h);
      if (lit) {
        e.fillStyle = '#ffc46a';
        e.fillRect(x, y, w, h);
      }
    }
  }

  const map = new THREE.CanvasTexture(albC);
  map.colorSpace = THREE.SRGBColorSpace;
  const emissiveMap = new THREE.CanvasTexture(emiC);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;

  // UV 반복 간격: 창문 하나 ≈ 3m × 3m 유지
  // (캔버스 256×512 = 1:2 비율 → 세로 타일은 가로 타일의 2배)
  return {
    material: new THREE.MeshLambertMaterial({
      map,
      emissiveMap,
      emissive: 0xffffff,
      emissiveIntensity: 0.22,
      side: THREE.DoubleSide,
    }),
    tileU: cols * 3,
    tileV: rows * 4.5,
  };
}

// ---------- ground (바닥 톤 + 잡티) ----------
function makeGroundTexture(size) {
  const S = 1024;
  const c = document.createElement('canvas');
  c.width = S; c.height = S;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#585c66'; // 낮 아스팔트/콘크리트 톤
  ctx.fillRect(0, 0, S, S);
  // 잡티 (블록 톤 변화)
  for (let i = 0; i < 2600; i++) {
    const g = 74 + Math.random() * 40;
    ctx.fillStyle = `rgb(${g},${g},${g + 6})`;
    const w = 8 + Math.random() * 42;
    ctx.fillRect(Math.random() * S, Math.random() * S, w, w * (0.5 + Math.random()));
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(size / 400, size / 400);
  tex.anisotropy = 4;
  return tex;
}

// ---------- 이름표 (스프라이트) ----------
function makeLabel(text, x, y, z, scale = 1) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 128;
  const ctx = c.getContext('2d');
  ctx.font = 'bold 58px "Malgun Gothic", "Apple SD Gothic Neo", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 10;
  ctx.strokeStyle = 'rgba(10,10,25,0.85)';
  ctx.strokeText(text, 256, 64);
  ctx.fillStyle = '#ffffff';
  ctx.fillText(text, 256, 64);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false })
  );
  sprite.position.set(x, y, z);
  sprite.scale.set(72 * scale, 18 * scale, 1);
  return sprite;
}

// ---------- 폴리곤 유틸 ----------
function shoelace(pts) {
  let a = 0;
  for (let i = 0, n = pts.length; i < n; i++) {
    const [x1, z1] = pts[i];
    const [x2, z2] = pts[(i + 1) % n];
    a += x1 * z2 - x2 * z1;
  }
  return a / 2;
}

// ============================================
export function createCity(scene, seoul) {
  // fetch-osm*.mjs와 동일한 투영 (랜드마크 좌표 변환용)
  const [LON0, LAT0] = seoul.meta.center;
  const M_LAT = 110540;
  const M_LON = 111320 * Math.cos((LAT0 * Math.PI) / 180);
  const proj = (lat, lon) => [(lon - LON0) * M_LON, -(lat - LAT0) * M_LAT];

  const colliders = [];    // {min: Vector3, max: Vector3}
  const swingTargets = []; // 거미줄 레이캐스트 대상 메시들

  // ---------- 파사드 3종 (저층/중층/고층) — 낮: 불켜진 창문 최소화 ----------
  const facades = [
    makeFacadeVariant('#59616f', 7, 7, 0.1),
    makeFacadeVariant('#475061', 6, 13, 0.12),
    makeFacadeVariant('#323b4f', 5, 18, 0.16),
  ];
  const roofMat = new THREE.MeshLambertMaterial({ color: 0x262a33, side: THREE.DoubleSide });

  // ---------- 건물 → 청크별 버퍼 ----------
  // chunkKey → { tiers: [ {pos:[], nor:[], uv:[]} x3 ], roof: {pos,nor,uv} }
  const chunks = new Map();
  const bounds = { x: 0, z: 0 };

  function tierOf(h) {
    return h < 55 ? 0 : h < 115 ? 1 : 2;
  }

  for (const b of seoul.buildings) {
    const flat = b.p;
    const n = flat.length / 2;
    if (n < 3) continue;
    let pts = [];
    for (let i = 0; i < n; i++) pts.push([flat[i * 2], flat[i * 2 + 1]]);
    if (shoelace(pts) < 0) pts.reverse(); // 일관된 바깥 법선 방향

    let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
    for (const [x, z] of pts) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    bounds.x = Math.max(bounds.x, Math.abs(minX), Math.abs(maxX));
    bounds.z = Math.max(bounds.z, Math.abs(minZ), Math.abs(maxZ));

    const cx = (minX + maxX) / 2;
    const cz = (minZ + maxZ) / 2;
    const key = Math.floor(cx / CHUNK) + ',' + Math.floor(cz / CHUNK);
    let ch = chunks.get(key);
    if (!ch) {
      ch = {
        tiers: [
          { pos: [], nor: [], uv: [] },
          { pos: [], nor: [], uv: [] },
          { pos: [], nor: [], uv: [] },
        ],
        roof: { pos: [], nor: [], uv: [] },
      };
      chunks.set(key, ch);
    }

    const h = b.h;
    const tier = ch.tiers[tierOf(h)];
    const { tileU, tileV } = facades[tierOf(h)];

    // 둘레 누적 거리 (UV u)
    const cum = [0];
    for (let i = 0; i < n; i++) {
      const [x0, z0] = pts[i];
      const [x1, z1] = pts[(i + 1) % n];
      cum.push(cum[i] + Math.hypot(x1 - x0, z1 - z0));
    }
    const vTop = h / tileV;

    // 벽면 (edge quad × 2 triangle)
    for (let i = 0; i < n; i++) {
      const [x0, z0] = pts[i];
      const [x1, z1] = pts[(i + 1) % n];
      const dx = x1 - x0, dz = z1 - z0;
      const len = Math.hypot(dx, dz) || 1;
      const nx = dz / len, nz = -dx / len; // 바깥 법선
      const u0 = cum[i] / tileU, u1 = cum[i + 1] / tileU;

      const P = tier.pos, N = tier.nor, U = tier.uv;
      // 감싸기 방향이 외측 법선(nx,0,nz)과 일치해야 바깥 면이 바르게 조명됨
      // (안쪽을 향하면 DoubleSide에서 법선이 뒤집혀 검은 면으로 보임)
      // tri1: b0, t1, b1 / tri2: b0, t0, t1
      P.push(x0, 0, z0, x1, h, z1, x1, 0, z1);
      P.push(x0, 0, z0, x0, h, z0, x1, h, z1);
      for (let k = 0; k < 6; k++) N.push(nx, 0, nz);
      U.push(u0, 0, u1, vTop, u1, 0, u0, 0, u0, vTop, u1, vTop);
    }

    // 지붕 (earcut 삼각화 — 센트로그램 팬은 오목 폴리곤에서 밖으로 삐져나감)
    const vec2s = pts.map(([x, z]) => new THREE.Vector2(x, z));
    const tris = THREE.ShapeUtils.triangulateShape(vec2s, []);
    for (const [ia, ib, ic] of tris) {
      // (x,z) 평면 CCW 삼각형의 법선은 -Y → 순서 뒤집어 위쪽을향하게
      const a = pts[ia], b = pts[ic], c = pts[ib];
      ch.roof.pos.push(a[0], h, a[1], b[0], h, b[1], c[0], h, c[1]);
      ch.roof.nor.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
      ch.roof.uv.push(0, 0, 0, 0, 0, 0);
    }

    colliders.push(makeAABB(minX, 0, minZ, maxX, h, maxZ));
  }

  // ---------- 청크 메시 생성 ----------
  // 주의: push(...arr) 스프레드는 수백만 요소에서 콜스택 초과 → 루프로 병합
  const pushAll = (dest, src) => {
    for (let i = 0; i < src.length; i++) dest.push(src[i]);
  };
  for (const [, ch] of chunks) {
    const pos = [], nor = [], uv = [];
    const groups = [];
    let start = 0;
    for (let t = 0; t < 3; t++) {
      const tier = ch.tiers[t];
      if (!tier.pos.length) continue;
      pushAll(pos, tier.pos);
      pushAll(nor, tier.nor);
      pushAll(uv, tier.uv);
      groups.push({ start, count: pos.length / 3 - start, mat: t });
      start = pos.length / 3;
    }
    if (ch.roof.pos.length) {
      pushAll(pos, ch.roof.pos);
      pushAll(nor, ch.roof.nor);
      pushAll(uv, ch.roof.uv);
      groups.push({ start, count: pos.length / 3 - start, mat: 3 });
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    for (const g of groups) geo.addGroup(g.start, g.count, g.mat);
    geo.computeBoundingSphere();

    const mesh = new THREE.Mesh(geo, [
      facades[0].material, facades[1].material, facades[2].material, roofMat,
    ]);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    swingTargets.push(mesh);
  }

  // ---------- ground ----------
  const groundSize = (bounds.x + bounds.z) + 2000;
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(groundSize, groundSize),
    new THREE.MeshLambertMaterial({ map: makeGroundTexture(groundSize) })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  // ---------- 한강 (outer 링 + island hole) ----------
  const waterMat = new THREE.MeshLambertMaterial({
    color: 0x2e6da0, emissive: 0x0a2438, side: THREE.DoubleSide,
  });
  let riverCX = 0, riverCZ = 0, riverN = 0;
  for (const rp of seoul.river) {
    const shape = new THREE.Shape(rp.outer.map(([x, z]) => new THREE.Vector2(x, -z)));
    for (const hole of rp.holes || []) {
      shape.holes.push(new THREE.Path(hole.map(([x, z]) => new THREE.Vector2(x, -z))));
    }
    const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape), waterMat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = 0.15;
    scene.add(mesh);
    for (const [x, z] of rp.outer) { riverCX += x; riverCZ += z; riverN++; }
  }
  if (riverN) { riverCX /= riverN; riverCZ /= riverN; }

  // ---------- 다리 (리본 병합) ----------
  const bridgeMat = new THREE.MeshLambertMaterial({ color: 0x6a7078, side: THREE.DoubleSide });
  const bpos = [];
  const HALF = 7; // 반 폭
  for (const br of seoul.bridges) {
    const pts = br.pts;
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, z0] = pts[i];
      const [x1, z1] = pts[i + 1];
      const dx = x1 - x0, dz = z1 - z0;
      const len = Math.hypot(dx, dz) || 1;
      const ox = (-dz / len) * HALF, oz = (dx / len) * HALF;
      // 덱
      bpos.push(x0 + ox, 5, z0 + oz, x1 + ox, 5, z1 + oz, x1 - ox, 5, z1 - oz);
      bpos.push(x0 + ox, 5, z0 + oz, x1 - ox, 5, z1 - oz, x0 - ox, 5, z0 - oz);
      // 난간
      for (const s of [1, -1]) {
        const ax = x0 + ox * s, az = z0 + oz * s;
        const bx = x1 + ox * s, bz = z1 + oz * s;
        bpos.push(ax, 5, az, bx, 5, bz, bx, 7.4, bz);
        bpos.push(ax, 5, az, bx, 7.4, bz, ax, 7.4, az);
      }
    }
  }
  if (bpos.length) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(bpos, 3));
    geo.computeVertexNormals();
    const bridgeMesh = new THREE.Mesh(geo, bridgeMat);
    bridgeMesh.castShadow = true;
    scene.add(bridgeMesh);
    swingTargets.push(bridgeMesh);
  }

  // ---------- 남산 + N서울타워 (실제 좌표) ----------
  const [TX, TZ] = proj(37.5512, 126.9882);
  const hill = new THREE.Mesh(
    new THREE.SphereGeometry(300, 28, 18),
    new THREE.MeshLambertMaterial({ color: 0x2f5d3a })
  );
  hill.scale.set(1, 0.22, 1);
  hill.position.set(TX, 0, TZ);
  hill.receiveShadow = true;
  scene.add(hill);
  swingTargets.push(hill);
  colliders.push(makeAABB(TX - 160, 0, TZ - 160, TX + 160, 55, TZ + 160));

  const towerMat = new THREE.MeshLambertMaterial({ color: 0xd8dce2 });
  const TB = 55; // 남산 정상 기준점

  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(3, 4.6, 55, 12), towerMat);
  shaft.position.set(TX, TB + 27.5, TZ);
  shaft.castShadow = true;
  scene.add(shaft);
  swingTargets.push(shaft);

  const deck = new THREE.Mesh(new THREE.CylinderGeometry(9.5, 8, 6, 16), towerMat);
  deck.position.set(TX, TB + 58, TZ);
  deck.castShadow = true;
  scene.add(deck);
  swingTargets.push(deck);

  const dome = new THREE.Mesh(new THREE.SphereGeometry(4.6, 12, 8), towerMat);
  dome.position.set(TX, TB + 62, TZ);
  scene.add(dome);

  const spire = new THREE.Mesh(
    new THREE.CylinderGeometry(0.35, 0.9, 30, 8),
    new THREE.MeshLambertMaterial({ color: 0xb0b8c0 })
  );
  spire.position.set(TX, TB + 79, TZ);
  scene.add(spire);

  colliders.push(makeAABB(TX - 5, TB, TZ - 5, TX + 5, TB + 55, TZ + 5));
  colliders.push(makeAABB(TX - 10, TB + 55, TZ - 10, TX + 10, TB + 61, TZ + 10));

  // ---------- 스폰 지점: 고층 건물 옥상 ----------
  // 중심가 3km 내 가장 높은 건물 (뷰 + 스윙 타겟 밀도 고려), 없으면 열린 광장
  let spawn = new THREE.Vector3(0, 0, 0);
  let spawnOk = false;
  let best = null, bestScore = -Infinity;
  for (const b of seoul.buildings) {
    const flat = b.p;
    const n = flat.length / 2;
    if (n < 3 || b.h < 60) continue;
    let cx = 0, cz = 0;
    let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
    for (let i = 0; i < n; i++) {
      const x = flat[i * 2], z = flat[i * 2 + 1];
      cx += x; cz += z;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
    cx /= n; cz /= n;
    // 슬림 건물 제외 (옥상이 너무 좁음)
    if (maxX - minX < 12 || maxZ - minZ < 12) continue;
    const distC = Math.hypot(cx, cz);
    if (distC > 3000) continue;
    const score = b.h - distC * 0.02;
    if (score > bestScore) { bestScore = score; best = [cx, b.h, cz]; }
  }
  if (best) {
    spawn.set(best[0], best[1], best[2]); // 옥상에 그대로 낙하
    spawnOk = true;
  }
  if (!spawnOk) {
    const candidates = [
      [37.5660, 126.9783], // 시청 광장
      [37.5585, 126.9800], // Namdaemun 골목
      [37.5445, 126.9885], // 명동 입구
      [37.5350, 126.9950], // 회현/남산 자락
    ];
    for (const [lat, lon] of candidates) {
      const [x, z] = proj(lat, lon);
      let open = true;
      for (const b of colliders) {
        if (x > b.min.x - 8 && x < b.max.x + 8 && z > b.min.z - 8 && z < b.max.z + 8) {
          open = false;
          break;
        }
      }
      if (open) {
        spawn.set(x, 0, z);
        spawnOk = true;
        break;
      }
    }
  }

  // 처음엔 N서울타워를 바라봄
  const spawnYaw = Math.atan2(TX - spawn.x, TZ - spawn.z);

  // ---------- 이름표 ----------
  scene.add(makeLabel('N서울타워', TX, TB + 100, TZ, 1.1));
  scene.add(makeLabel('한강', riverCX || 0, 14, riverCZ || 0, 1.2));
  const [GX, GZ] = proj(37.502, 127.01);
  scene.add(makeLabel('강남 방면', GX, 90, GZ, 1));
  const [CX, CZ] = proj(37.566, 126.9783);
  scene.add(makeLabel('시청', CX, 40, CZ, 0.9));

  // ---------- 충돌체 공간 그리드 + 레이-상자 테스트 ----------
  // 카메라 부옴(boom) 레이캐스트는 매 프레임이라 메시 레이캐스트가 비싸다 →
  // AABB slab 테스트를 그리드로 가속 (건물 형상은 AABB 충돌체와 동일)
  const GCELL = 250;
  const grid = new Map();
  const gridInsert = (b) => {
    const gx0 = Math.floor(b.min.x / GCELL), gx1 = Math.floor(b.max.x / GCELL);
    const gz0 = Math.floor(b.min.z / GCELL), gz1 = Math.floor(b.max.z / GCELL);
    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gz = gz0; gz <= gz1; gz++) {
        const k = gx + ',' + gz;
        let arr = grid.get(k);
        if (!arr) { arr = []; grid.set(k, arr); }
        arr.push(b);
      }
    }
  };
  for (const b of colliders) gridInsert(b);

  /** origin에서 dir 방향으로 최대 maxDist까지 중첩 AABB까지의 거리 (없으면 null) */
  function rayBox(origin, dir, maxDist) {
    const gx0 = Math.floor((origin.x - maxDist) / GCELL);
    const gx1 = Math.floor((origin.x + maxDist) / GCELL);
    const gz0 = Math.floor((origin.z - maxDist) / GCELL);
    const gz1 = Math.floor((origin.z + maxDist) / GCELL);
    let best = Infinity;
    const seen = new Set();
    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gz = gz0; gz <= gz1; gz++) {
        const arr = grid.get(gx + ',' + gz);
        if (!arr) continue;
        for (const b of arr) {
          if (seen.has(b)) continue;
          seen.add(b);
          // slab 테스트 (3축)
          let tmin = 0, tmax = maxDist;
          let ok = true;
          for (const axis of ['x', 'y', 'z']) {
            const o = origin[axis];
            const d = dir[axis];
            const lo = b.min[axis], hi = b.max[axis];
            if (Math.abs(d) < 1e-8) {
              if (o < lo || o > hi) { ok = false; break; }
            } else {
              let t1 = (lo - o) / d, t2 = (hi - o) / d;
              if (t1 > t2) { const t = t1; t1 = t2; t2 = t; }
              if (t1 > tmin) tmin = t1;
              if (t2 < tmax) tmax = t2;
              if (tmin > tmax) { ok = false; break; }
            }
          }
          if (ok && tmin < best) best = tmin;
        }
      }
    }
    return best < maxDist ? best : null;
  }

  return {
    colliders,
    swingTargets,
    spawn,
    spawnYaw,
    rayBox,
    bounds: Math.ceil(Math.max(bounds.x, bounds.z) + 600), // main.js 세계 경계용
    attribution: seoul.meta.attribution,
  };
}