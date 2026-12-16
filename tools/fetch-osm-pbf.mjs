// 서울 OSM 데이터 변환 — Geofabrik 한국 .osm.pbf → public/data/seoul.json
//
// Overpass 미러가 불안정할 때의 대체 경로 (3패스 파이프라인):
//   pass 1: relation 스캔 → 한강/남한강 물 multipolygon의 member way 수집
//   pass 2: node(확장bbox) + way → 건물/다리/연못 + 한강 member way의 refs 보관
//   pass 3: node 재스캔 → 한강 way ref 좌표 해석 → way 체이닝으로 링 조립
//           → 게임 영역 사각형으로 클리핑 → outer/holes 폴리곤 출력
//
// Usage: node tools/fetch-osm-pbf.mjs [pbf경로]
import { createReadStream } from 'node:fs';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import parseOSM from 'osm-pbf-parser';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PBF = process.argv[2] || '/tmp/opencode/south-korea.osm.pbf';

// ---- fetch-osm.mjs와 동일한 범위/투영 ----
const BBOX = { s: 37.495, w: 126.955, n: 37.570, e: 127.035 };
const MARGIN = 0.03;   // 한강 way가 bbox 밖으로 나가므로 노드는 여유 범위까지
const CLIP = 4600;     // 한강 링 클리핑 반폭 (ground 평면 안쪽)

const LAT0 = (BBOX.s + BBOX.n) / 2;
const LON0 = (BBOX.w + BBOX.e) / 2;
const M_PER_LAT = 110540;
const M_PER_LON = 111320 * Math.cos((LAT0 * Math.PI) / 180);
const px = (lon) => (lon - LON0) * M_PER_LON;
const pz = (lat) => -(lat - LAT0) * M_PER_LAT;

const inBox = (lat, lon, m = 0) =>
  lat >= BBOX.s - m && lat <= BBOX.n + m && lon >= BBOX.w - m && lon <= BBOX.e + m;

// 한강 본류/지류 이름 (북한강은 게임 영역 밖 → 제외)
const isHanWater = (tags) => {
  const n = tags.name || '';
  if (!/한강|Han ?River|Hangang/i.test(n)) return false;
  if (/북한|Bukhan|Pukhan/i.test(n)) return false;
  return tags.natural === 'water' || tags.water === 'river' || tags.waterway === 'river';
};

// ---- Douglas-Peucker 간소화 ----
function simplify(pts, eps) {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, az] = pts[a];
    const [bx, bz] = pts[b];
    const dx = bx - ax, dz = bz - az;
    const len2 = dx * dx + dz * dz || 1;
    let maxD = -1, idx = -1;
    for (let i = a + 1; i < b; i++) {
      const [x, z] = pts[i];
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len2));
      const d = Math.hypot(x - (ax + t * dx), z - (az + t * dz));
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (maxD > eps && idx > 0) {
      keep[idx] = 1;
      stack.push([a, idx], [idx, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

function polyArea(pts) {
  let a = 0;
  for (let i = 0, n = pts.length; i < n; i++) {
    const [x1, z1] = pts[i];
    const [x2, z2] = pts[(i + 1) % n];
    a += x1 * z2 - x2 * z1;
  }
  return Math.abs(a) / 2;
}

function heightOf(tags) {
  const h = parseFloat(tags.height);
  if (Number.isFinite(h)) return Math.min(Math.max(h, 4), 320);
  const lv = parseFloat(tags['building:levels']);
  if (Number.isFinite(lv) && lv > 0) return Math.min(Math.max(lv * 3.2, 4), 320);
  return null;
}

// ---- Sutherland-Hodgman 사각형 클리핑 ----
function clipRect(pts, half) {
  const clipEdge = (input, inside, intersect, edgeTest) => {
    const out = [];
    for (let i = 0; i < input.length; i++) {
      const cur = input[i], prev = input[(i + input.length - 1) % input.length];
      const curIn = inside(cur), prevIn = inside(prev);
      if (curIn) {
        if (!prevIn) out.push(intersect(prev, cur));
        out.push(cur);
      } else if (prevIn) {
        out.push(intersect(prev, cur));
      }
    }
    return out;
  };
  let p = pts;
  p = clipEdge(p, (q) => q[0] >= -half, (a, b) => {
    const t = (-half - a[0]) / (b[0] - a[0]);
    return [-half, a[1] + t * (b[1] - a[1])];
  });
  p = clipEdge(p, (q) => q[0] <= half, (a, b) => {
    const t = (half - a[0]) / (b[0] - a[0]);
    return [half, a[1] + t * (b[1] - a[1])];
  });
  p = clipEdge(p, (q) => q[1] >= -half, (a, b) => {
    const t = (-half - a[1]) / (b[1] - a[1]);
    return [a[0] + t * (b[0] - a[0]), -half];
  });
  p = clipEdge(p, (q) => q[1] <= half, (a, b) => {
    const t = (half - a[1]) / (b[1] - a[1]);
    return [a[0] + t * (b[0] - a[0]), half];
  });
  return p;
}

// ---- way 체이닝 (shared node id로 링 조립) ----
function chainRings(wayRefLists) {
  // wayRefLists: [{refs: [nodeId,...]}] — 각 way의 노드 id 목록
  const at = new Map(); // nodeId → [{wi, end}]
  wayRefLists.forEach((w, wi) => {
    if (w.refs.length < 2) return;
    const a = w.refs[0], b = w.refs[w.refs.length - 1];
    if (!at.has(a)) at.set(a, []);
    at.get(a).push({ wi, end: 0 });
    if (b !== a) {
      if (!at.has(b)) at.set(b, []);
      at.get(b).push({ wi, end: 1 });
    }
  });

  const used = new Array(wayRefLists.length).fill(false);
  const rings = [];
  for (let start = 0; start < wayRefLists.length; start++) {
    if (used[start] || wayRefLists[start].refs.length < 2) continue;
    used[start] = true;
    const ring = [...wayRefLists[start].refs];
    let closed = ring[0] === ring[ring.length - 1];
    // 양 끝에서 이어서 고리(ring) 만들기
    for (let guard = 0; guard < 500 && !closed; guard++) {
      let extended = false;
      for (const end of ['tail', 'head']) {
        const tipId = end === 'tail' ? ring[ring.length - 1] : ring[0];
        const candidates = at.get(tipId) || [];
        for (const c of candidates) {
          if (used[c.wi]) continue;
          const w = wayRefLists[c.wi];
          if (w.refs.length < 2) continue;
          used[c.wi] = true;
          if (end === 'tail') {
            // tip X에서 way 이어붙이기: X가 way 시작(end 0)이면 정방향,
            // 끝(end 1)이면 역방향으로 순회
            const append = c.end === 0 ? w.refs : [...w.refs].reverse();
            ring.push(...append.slice(1));
          } else {
            const prepend = c.end === 0 ? [...w.refs].reverse() : w.refs;
            ring.unshift(...prepend.slice(0, -1));
          }
          extended = true;
          break;
        }
        if (extended) break;
      }
      if (!extended) break;
      if (ring[0] === ring[ring.length - 1]) closed = true;
    }
    if (closed && ring.length >= 4) rings.push(ring);
  }
  return rings;
}

// ============================================
// pass 1: relation → 한강 물 relation의 member way 수집
// ============================================
console.log('pass 1: relations…');
const waterRels = []; // {id, name, outer: [wayId], inner: [wayId]}
const riverWayIds = new Set();
{
  const stream = createReadStream(PBF).pipe(parseOSM());
  await new Promise((resolve, reject) => {
    stream.on('data', (items) => {
      for (const el of items) {
        if (el.type !== 'relation') continue;
        if (!isHanWater(el.tags || {})) continue;
        const outer = [], inner = [];
        for (const m of el.members) {
          if (m.type !== 'way') continue;
          if (m.role === 'inner') inner.push(m.id);
          else outer.push(m.id); // outer 또는 빈 role
        }
        if (!outer.length) continue;
        waterRels.push({ id: el.id, name: el.tags.name, outer, inner });
        for (const id of [...outer, ...inner]) riverWayIds.add(id);
      }
    });
    stream.on('end', resolve);
    stream.on('error', reject);
  });
  console.log(`  한강 물 relation: ${waterRels.length}개, member way: ${riverWayIds.size}개`);
}

// ============================================
// pass 2: node(확장bbox) + way → 건물/다리/연못 + 한강 way refs
// ============================================
console.log('pass 2: nodes + ways…');
const nodes = new Map();          // id → [x, z] (확장bbox 내)
const riverWayRefs = new Map();   // wayId → [nodeId,...]
const neededNodeIds = new Set();  // pass 3에서 해석할 노드
const buildings = [];
const riverPolys = [];            // {outer: [[x,z],...]} (연못 등)
const bridges = [];
let nNodes = 0, nWays = 0;

{
  const stream = createReadStream(PBF).pipe(parseOSM());
  await new Promise((resolve, reject) => {
    stream.on('data', (items) => {
      for (const el of items) {
        if (el.type === 'node') {
          nNodes++;
          if (inBox(el.lat, el.lon, MARGIN)) nodes.set(el.id, [px(el.lon), pz(el.lat)]);
        } else if (el.type === 'way') {
          nWays++;
          const tags = el.tags || {};
          const refs = el.refs;

          if (riverWayIds.has(el.id)) {
            riverWayRefs.set(el.id, refs);
            for (const id of refs) neededNodeIds.add(id);
          }

          // bbox 밖으로 나가는 way는 buildings 판정에서 제외
          let allIn = true;
          const pts = [];
          for (const id of refs) {
            const p = nodes.get(id);
            if (p) pts.push(p);
            else { allIn = false; break; }
          }
          if (!allIn) continue;

          if (tags.bridge === 'yes' && tags.highway) {
            if (pts.length >= 2) bridges.push({ name: tags.name || '', pts: simplify(pts, 4) });
            continue;
          }
          if (tags.natural === 'water') {
            const area = polyArea(pts);
            if (area > 5000) {
              riverPolys.push({
                outer: simplify(pts, 6).map(([x, z]) => [Math.round(x), Math.round(z)]),
                holes: [],
              });
            }
            continue;
          }
          if (tags.building || tags.man_made === 'tower') {
            const area = polyArea(pts);
            if (area < 40) continue;
            let cx = 0, cz = 0;
            for (const [x, z] of pts) { cx += x; cz += z; }
            cx /= pts.length; cz /= pts.length;
            if (Math.abs(cx) > (BBOX.e - BBOX.w) * M_PER_LON / 2 + 500) continue;
            if (Math.abs(cz) > (BBOX.n - BBOX.s) * M_PER_LAT / 2 + 500) continue;
            const h = heightOf(tags);
            const simp = simplify(pts, 2.0).slice(0, 12);
            if (simp.length < 3) continue;
            const flat = [];
            for (const [x, z] of simp) flat.push(Math.round(x * 2) / 2, Math.round(z * 2) / 2);
            buildings.push({ p: flat, h: h ?? 10, tower: tags.man_made === 'tower' ? 1 : 0 });
          }
        }
      }
      if (nNodes % 10000000 < 110000) {
        console.log(`  ... nodes ${Math.round(nNodes / 1e6)}M, buildings ${buildings.length}`);
      }
    });
    stream.on('end', resolve);
    stream.on('error', reject);
  });
  console.log(`  buildings: ${buildings.length}, bridges: ${bridges.length}, 한강 way refs: ${riverWayRefs.size}/${riverWayIds.size}`);
}

// ============================================
// pass 3: node 재스캔 → 한강 way 좌표 해석 → 링 조립
// ============================================
console.log('pass 3: resolve river nodes…');
const riverCoords = new Map(); // nodeId → [x, z]
{
  const stream = createReadStream(PBF).pipe(parseOSM());
  await new Promise((resolve, reject) => {
    stream.on('data', (items) => {
      for (const el of items) {
        if (el.type !== 'node') continue;
        if (neededNodeIds.has(el.id)) {
          riverCoords.set(el.id, [px(el.lon), pz(el.lat)]);
        }
      }
    });
    stream.on('end', resolve);
    stream.on('error', reject);
  });
  console.log(`  해석된 노드: ${riverCoords.size}/${neededNodeIds.size}`);
}

// ---- relation별 링 조립 + 클리핑 ----
const river = []; // [{outer: [[x,z],...], holes: [[[x,z],...],...]}]
let ringsTotal = 0;
const diag = { dropShort: 0, dropClip: 0, dropArea: 0 };
for (const rel of waterRels) {
  const toRefList = (ids) => ids
    .map((id) => riverWayRefs.get(id))
    .filter(Boolean)
    .map((refs) => ({ refs }));
  const outerRings = chainRings(toRefList(rel.outer));
  const innerRings = chainRings(toRefList(rel.inner));
  ringsTotal += outerRings.length + innerRings.length;

  // 클리핑 + 면적 필터
  const outers = [];
  for (const ring of outerRings) {
    const pts = ring.map((id) => riverCoords.get(id)).filter(Boolean);
    if (pts.length < 4) { diag.dropShort++; continue; }
    const clipped = clipRect(simplify(pts, 8), CLIP);
    if (clipped.length < 4) { diag.dropClip++; continue; }
    if (polyArea(clipped) <= 20000) {
      diag.dropArea++;
      if (diag.dropArea <= 3) console.log(`    링 탈락(면적 ${Math.round(polyArea(clipped))}m²): ${rel.name} ${pts.length}점`);
      continue;
    }
    outers.push(clipped.map(([x, z]) => [Math.round(x), Math.round(z)]));
  }
  if (!outers.length) continue;

  // inner 링은 포함하는 outer에 hole로 귀속 (점-폴리곤 테스트)
  const pointInRing = (ring, [x, z]) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, zi] = ring[i], [xj, zj] = ring[j];
      if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
    }
    return inside;
  };
  const holesByOuter = new Map(outers.map((o) => [o, []]));
  for (const ring of innerRings) {
    const pts = ring.map((id) => riverCoords.get(id)).filter(Boolean);
    if (pts.length < 4) continue;
    const clipped = clipRect(simplify(pts, 8), CLIP);
    if (clipped.length < 4 || polyArea(clipped) < 2000) continue;
    const hp = clipped.map(([x, z]) => [Math.round(x), Math.round(z)]);
    // 가장 잘 맞는(작은) outer에 귀속
    let best = null, bestArea = Infinity;
    for (const o of outers) {
      if (pointInRing(o, hp[0])) {
        const a = polyArea(o);
        if (a < bestArea) { bestArea = a; best = o; }
      }
    }
    if (best) holesByOuter.get(best).push(hp);
  }

  for (const o of outers) {
    river.push({ outer: o, holes: holesByOuter.get(o) });
  }
}
console.log(`한강 링: ${ringsTotal}개 조립 → 게임영역 남는 폴리곤: ${river.length} (탈락: 점부족 ${diag.dropShort}, 클립 ${diag.dropClip}, 면적 ${diag.dropArea})`);

// ---- 출력 ----
const out = {
  meta: {
    center: [LON0, LAT0],
    bbox: [BBOX.s, BBOX.w, BBOX.n, BBOX.e],
    attribution: '© OpenStreetMap contributors (ODbL)',
    source: 'geofabrik south-korea-latest.osm.pbf',
  },
  buildings,
  river: [...river, ...riverPolys],
  bridges: bridges.map((b) => ({ name: b.name, pts: b.pts.map(([x, z]) => [Math.round(x), Math.round(z)]) })),
};

mkdirSync(join(ROOT, 'public', 'data'), { recursive: true });
const outPath = join(ROOT, 'public', 'data', 'seoul.json');
writeFileSync(outPath, JSON.stringify(out));
console.log(`saved: public/data/seoul.json (${Math.round(JSON.stringify(out).length / 1024)} KB)`);