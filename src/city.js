import * as THREE from 'three';

// ============================================
// 절차적으로 생성되는 서울 도시
//  - 100m 그리드 블록 + 빌딩 (높이 3단계 파사드 질감)
//  - 남산 + N서울타워 / 한강 + 다리 / 초고층 타워
//  - 반출: 충돌체(AABB) 목록, 거미줄 레이캐스트 대상 목록
// ============================================

const CELL = 100;          // 블록 간격
const GROUND_SIZE = 3200;  //ground 평면 크기

// 고정 시드 → 매번 같은 도시가 생성됨
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function dist2D(ax, az, bx, bz) {
  return Math.hypot(ax - bx, az - bz);
}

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

  // 층 줄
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

  const facade = new THREE.MeshLambertMaterial({
    map,
    emissiveMap,
    emissive: 0xffffff,
    emissiveIntensity: 0.55,
  });
  const roof = new THREE.MeshLambertMaterial({ color: 0x262a33 });
  // BoxGeometry 재질 순서: +x, -x, +y(지붕), -y, +z, -z
  return [facade, facade, roof, roof, facade, facade];
}

// ---------- ground (도로 그리드) ----------
function makeGroundTexture() {
  const S = 2048;
  const c = document.createElement('canvas');
  c.width = S; c.height = S;
  const ctx = c.getContext('2d');

  ctx.fillStyle = '#23232b';
  ctx.fillRect(0, 0, S, S);

  const px = (v) => ((v + GROUND_SIZE / 2) / GROUND_SIZE) * S;
  const roadW = (24 / GROUND_SIZE) * S;

  ctx.fillStyle = '#37373f';
  for (let g = -16; g <= 15; g++) {
    const line = g * CELL + CELL / 2;
    ctx.fillRect(px(line) - roadW / 2, 0, roadW, S);
    ctx.fillRect(0, px(line) - roadW / 2, S, roadW);
  }

  // 중앙 광장 (스폰 지점)
  ctx.fillStyle = '#41414c';
  ctx.fillRect(px(-90), px(-90), px(90) - px(-90), px(90) - px(-90));

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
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

// ============================================
export function createCity(scene) {
  const colliders = [];    // {min: Vector3, max: Vector3}
  const swingTargets = []; // 거미줄 레이캐스트 대상 메시들
  const rng = mulberry32(20261216);

  // ---------- ground ----------
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(GROUND_SIZE, GROUND_SIZE),
    new THREE.MeshLambertMaterial({ map: makeGroundTexture() })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  // ---------- 한강 ----------
  const RIVER_Z0 = 680, RIVER_Z1 = 980;
  const river = new THREE.Mesh(
    new THREE.PlaneGeometry(GROUND_SIZE, RIVER_Z1 - RIVER_Z0),
    new THREE.MeshLambertMaterial({ color: 0x14304e, emissive: 0x081c30 })
  );
  river.rotation.x = -Math.PI / 2;
  river.position.set(0, 0.12, (RIVER_Z0 + RIVER_Z1) / 2);
  scene.add(river);

  // ---------- 빌딩 재질 3종 (저층/중층/고층) ----------
  const facadeSets = [
    makeFacadeVariant('#59616f', 7, 7, 0.3),
    makeFacadeVariant('#475061', 6, 13, 0.38),
    makeFacadeVariant('#323b4f', 5, 18, 0.46),
  ];
  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  boxGeo.translate(0, 0.5, 0); // 원점을 아래 중앙에
  const antennaGeo = new THREE.CylinderGeometry(0.25, 0.6, 14, 6);
  const antennaMat = new THREE.MeshLambertMaterial({ color: 0x9aa7b5 });

  function addBuilding(x, z, w, d, h, setIndex) {
    const mesh = new THREE.Mesh(boxGeo, facadeSets[setIndex]);
    mesh.position.set(x, 0, z);
    mesh.scale.set(w, h, d);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    swingTargets.push(mesh);
    colliders.push(makeAABB(x - w / 2, 0, z - d / 2, x + w / 2, h, z + d / 2));

    // 높은 빌딩에는 안테나
    if (h > 120 && rng() < 0.75) {
      const ant = new THREE.Mesh(antennaGeo, antennaMat);
      ant.position.set(x, h + 7, z);
      scene.add(ant);
    }
    return mesh;
  }

  // ---------- 시가지 블록 (강 이북: 도심) ----------
  for (let gx = -7; gx <= 7; gx++) {
    for (let gz = -7; gz <= 6; gz++) {
      const cx = gx * CELL;
      const cz = gz * CELL;

      if (Math.abs(cx) < 150 && Math.abs(cz) < 150) continue; // 중앙 광장
      if (dist2D(cx, cz, -350, -350) < 200) continue;         // 남산 공원
      if (dist2D(cx, cz, 430, -120) < 90) continue;           // 초고층 타워 부지

      const downtown = Math.max(0, 1 - Math.hypot(cx, cz) / 850);
      const n = 1 + Math.floor(rng() * 3);
      for (let i = 0; i < n; i++) {
        const w = 18 + rng() * 26;
        const d = 18 + rng() * 26;
        const ox = (rng() - 0.5) * (CELL - 34 - w);
        const oz = (rng() - 0.5) * (CELL - 34 - d);
        let h = 14 + rng() * 32 + downtown * (55 + rng() * 135);
        h = Math.min(h, 235);
        const set = h < 55 ? 0 : h < 115 ? 1 : 2;
        addBuilding(cx + ox, cz + oz, w, d, h, set);
      }
    }
  }

  // ---------- 강남 (강 남안: 균일한 중층) ----------
  for (const cz of [1060, 1160, 1260]) {
    for (let gx = -7; gx <= 7; gx++) {
      const cx = gx * CELL;
      const n = 1 + Math.floor(rng() * 2);
      for (let i = 0; i < n; i++) {
        const w = 20 + rng() * 24;
        const d = 20 + rng() * 24;
        const ox = (rng() - 0.5) * (CELL - 34 - w);
        const oz = (rng() - 0.5) * (CELL - 34 - d);
        const h = 25 + rng() * 55;
        addBuilding(cx + ox, cz + oz, w, d, h, h < 55 ? 0 : 1);
      }
    }
  }

  // ---------- 남산 + N서울타워 ----------
  const hill = new THREE.Mesh(
    new THREE.SphereGeometry(115, 24, 16),
    new THREE.MeshLambertMaterial({ color: 0x2f5d3a })
  );
  hill.scale.set(1, 0.2, 1);
  hill.position.set(-350, 0, -350);
  hill.receiveShadow = true;
  scene.add(hill);
  swingTargets.push(hill);
  colliders.push(makeAABB(-425, 0, -425, -275, 22, -275));

  const towerMat = new THREE.MeshLambertMaterial({ color: 0xd8dce2 });
  const TX = -350, TZ = -350, TB = 20; // 타워 기준점 (남산 정상)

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

  // ---------- 초고층 타워 (롯데월드타워풍) ----------
  const SX = 430, SZ = -120;
  let y = 0;
  for (const [w, h] of [[46, 95], [36, 85], [26, 70]]) {
    const m = new THREE.Mesh(boxGeo, facadeSets[2]);
    m.position.set(SX, y, SZ);
    m.scale.set(w, h, w);
    m.castShadow = true;
    m.receiveShadow = true;
    scene.add(m);
    swingTargets.push(m);
    y += h;
  }
  const stSpire = new THREE.Mesh(
    new THREE.CylinderGeometry(0.4, 1.6, 36, 8),
    new THREE.MeshLambertMaterial({ color: 0xc8d0d8 })
  );
  stSpire.position.set(SX, y + 18, SZ);
  scene.add(stSpire);
  colliders.push(makeAABB(SX - 23, 0, SZ - 23, SX + 23, y, SZ + 23));

  // ---------- 한강 다리 2개 ----------
  const bridgeMat = new THREE.MeshLambertMaterial({ color: 0x6a7078 });
  const bridgeDeckGeo = new THREE.BoxGeometry(26, 2.5, 430);
  const railGeo = new THREE.BoxGeometry(1.2, 2.6, 430);
  const pierGeo = new THREE.BoxGeometry(5, 34, 5);
  for (const bx of [-250, 300]) {
    const bridgeDeck = new THREE.Mesh(bridgeDeckGeo, bridgeMat);
    bridgeDeck.position.set(bx, 3.5, 830);
    bridgeDeck.castShadow = true;
    bridgeDeck.receiveShadow = true;
    scene.add(bridgeDeck);
    swingTargets.push(bridgeDeck);

    for (const side of [-12.5, 12.5]) {
      const rail = new THREE.Mesh(railGeo, bridgeMat);
      rail.position.set(bx + side, 6, 830);
      scene.add(rail);
    }
    for (const pz of [700, 960]) {
      const pier = new THREE.Mesh(pierGeo, bridgeMat);
      pier.position.set(bx, 17, pz);
      pier.castShadow = true;
      scene.add(pier);
      swingTargets.push(pier);
      colliders.push(makeAABB(bx - 2.5, 0, pz - 2.5, bx + 2.5, 34, pz + 2.5));
    }
    colliders.push(makeAABB(bx - 13, 0, 615, bx + 13, 4.75, 1045));
  }

  // ---------- 이름표 ----------
  scene.add(makeLabel('N남산타워', TX, 122, TZ, 1.1));
  scene.add(makeLabel('롯데월드타워', SX, y + 48, SZ, 1.1));
  scene.add(makeLabel('한강', 0, 14, 830, 1.2));
  scene.add(makeLabel('강남', 0, 95, 1160, 1));
  scene.add(makeLabel('서울 광장', 0, 26, 0, 0.9));

  return {
    colliders,
    swingTargets,
    spawn: new THREE.Vector3(0, 0, 0),
  };
}