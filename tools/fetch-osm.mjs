// Seoul OSM data fetch script
// Downloads building outlines/heights etc. from the Overpass mirror (kumi) and
// converts them to a compact JSON that the game can use.
// Usage: node tools/fetch-osm.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// ---- Target area (bbox) ----
// Includes: Namsan / N Seoul Tower, City Hall, Han River, Yeouido, northern Gangnam
const BBOX = { s: 37.495, w: 126.955, n: 37.570, e: 127.035 };

// ---- Projection: lat/lon → game meters ----
const LAT0 = (BBOX.s + BBOX.n) / 2;
const LON0 = (BBOX.w + BBOX.e) / 2;
const M_PER_LAT = 110540;                      // meters per 1° latitude
const M_PER_LON = 111320 * Math.cos(LAT0 * Math.PI / 180); // meters per 1° longitude

const px = (lon) => (lon - LON0) * M_PER_LON;
const pz = (lat) => -(lat - LAT0) * M_PER_LAT; // north = -Z (matches current game coordinate system)

const MIRRORS = [
  'https://overpass.openstreetmap.fr/api/interpreter',
  'https://overpass.osm.ch/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

// 이 네트워크에서 node fetch는 TLS 연결에 실패(curl만 정상) → curl로 받는다
function overpass(query) {
  let lastErr;
  for (const mirror of MIRRORS) {
    try {
      const body = execFileSync(
        'curl',
        [
          '-sf', '-m', '150',
          '-H', 'User-Agent: seoul-web-swing/1.0 (hobby-game; building data fetch)',
          '--data-urlencode', 'data=' + query,
          mirror,
        ],
        { maxBuffer: 512 * 1024 * 1024, encoding: 'utf8' },
      );
      const json = JSON.parse(body);
      // 일부 미러는 HTTP 200으로 빈 결과를 줌 → 실패로 간주하고 다음 미러 시도
      if (Array.isArray(json.elements) && json.elements.length === 0) {
        throw new Error('빈 응답 (미러 DB 문제일 수 있음)');
      }
      return json;
    } catch (e) {
      lastErr = e;
      console.warn(`  mirror failed: ${mirror} (${e.message?.slice(0, 120)})`);
    }
  }
  throw lastErr;
}

// ---- Polygon simplification (Douglas-Peucker) ----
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

// ---- Height estimation ----
function heightOf(tags) {
  const h = parseFloat(tags.height);
  if (Number.isFinite(h)) return Math.min(Math.max(h, 4), 320);
  const lv = parseFloat(tags['building:levels']);
  if (Number.isFinite(lv) && lv > 0) return Math.min(Math.max(lv * 3.2, 4), 320);
  return null; // no height info
}

// ---- Tile-unit download (to avoid timeouts), with retry rounds ----
const TILES_X = 3, TILES_Y = 3;
const allElements = new Map();

const tiles = [];
for (let ty = 0; ty < TILES_Y; ty++) {
  for (let tx = 0; tx < TILES_X; tx++) {
    tiles.push({
      s: BBOX.s + (BBOX.n - BBOX.s) * ty / TILES_Y,
      n: BBOX.s + (BBOX.n - BBOX.s) * (ty + 1) / TILES_Y,
      w: BBOX.w + (BBOX.e - BBOX.w) * tx / TILES_X,
      e: BBOX.w + (BBOX.e - BBOX.w) * (tx + 1) / TILES_X,
      idx: ty * TILES_X + tx + 1,
    });
  }
}

const fetchTile = (t) => {
  const q = `[out:json][timeout:80];
(
  way["building"](${t.s},${t.w},${t.n},${t.e});
  way["man_made"="tower"](${t.s},${t.w},${t.n},${t.e});
  way["natural"="water"]["name"~"한강"](${t.s},${t.w},${t.n},${t.e});
  relation["natural"="water"]["name"~"한강"](${t.s},${t.w},${t.n},${t.e});
  way["bridge"="yes"]["highway"](${t.s},${t.w},${t.n},${t.e});
);
out geom;`;
  const json = overpass(q);
  let n = 0;
  for (const el of json.elements || []) {
    if (!el.geometry) continue;
    allElements.set(el.type + '/' + el.id, el);
    n++;
  }
  return n;
};

let failed = tiles;
for (let round = 1; round <= 3 && failed.length; round++) {
  const stillFailed = [];
  for (const t of failed) {
    console.log(`tile ${t.idx}/9 (round ${round}): (${t.s.toFixed(3)},${t.w.toFixed(3)})~(${t.n.toFixed(3)},${t.e.toFixed(3)})`);
    try {
      const n = fetchTile(t);
      console.log(`  → ${n} elements`);
    } catch (e) {
      console.warn(`  tile ${t.idx} 실패: ${e.message?.slice(0, 100)}`);
      stillFailed.push(t);
    }
    await new Promise((r) => setTimeout(r, round > 1 ? 5000 : 2000)); // mirror courtesy / backoff
  }
  failed = stillFailed;
}
if (failed.length) {
  console.error(`남은 실패 타일: ${failed.map((t) => t.idx).join(', ')} — 스크립트를 다시 실행하면 이미 받은 타일과 합쳐집니다`);
  process.exitCode = 1;
}

console.log(`downloaded elements: ${allElements.size}`);

// ---- Classification ----
const buildings = [];
const riverPolys = [];
const bridges = [];

let seeded = 7;
const rand = () => {
  seeded = (seeded + 0x6d2b79f5) | 0;
  let t = seeded;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

for (const el of allElements.values()) {
  if (el.type === 'relation' && el.members) {
    // Han River polygon: outer ring of members with role outer
    for (const m of el.members) {
      if (m.role !== 'outer' || !m.geometry) continue;
      const pts = m.geometry.map((g) => [px(g.lon), pz(g.lat)]);
      riverPolys.push(pts);
    }
    continue;
  }
  if (el.type !== 'way') continue;
  const tags = el.tags || {};
  const pts = el.geometry.map((g) => [px(g.lon), pz(g.lat)]);

  if (tags.bridge === 'yes' && tags.highway) {
    if (pts.length >= 2) {
      bridges.push({ name: tags.name || '', pts: simplify(pts, 4) });
    }
    continue;
  }
  if (tags.natural === 'water') {
    riverPolys.push(pts);
    continue;
  }
  if (tags.building || tags.man_made === 'tower') {
    const area = polyArea(pts);
    if (area < 40) continue;              // too small
    const h = heightOf(tags);
    const low = h === null;
    if (low && area < 90 && rand() > 0.45) continue; // thin out low-rise without height info
    const simp = simplify(pts, 1.6).slice(0, 14);
    if (simp.length < 3) continue;
    const flat = [];
    for (const [x, z] of simp) { flat.push(Math.round(x * 2) / 2, Math.round(z * 2) / 2); }
    buildings.push({
      p: flat,
      h: h ?? 10 + rand() * 8,
      tower: tags.man_made === 'tower' ? 1 : 0,
    });
  }
}

console.log(`buildings: ${buildings.length}, river polygons: ${riverPolys.length}, bridges: ${bridges.length}`);

const out = {
  meta: {
    center: [LON0, LAT0],
    bbox: [BBOX.s, BBOX.w, BBOX.n, BBOX.e],
    attribution: '© OpenStreetMap contributors (ODbL)',
  },
  buildings,
  // 한강 등 물 폴리곤: {outer: [[x,z],...], holes: []} 형식 (fetch-osm-pbf.mjs와 동일)
  river: riverPolys.map((pts) => ({
    outer: simplify(pts, 6).map(([x, z]) => [Math.round(x), Math.round(z)]),
    holes: [],
  })),
  bridges: bridges.map((b) => ({ name: b.name, pts: b.pts.map(([x, z]) => [Math.round(x), Math.round(z)]) })),
};

mkdirSync(join(ROOT, 'public', 'data'), { recursive: true });
const outPath = join(ROOT, 'public', 'data', 'seoul.json');
writeFileSync(outPath, JSON.stringify(out));
const kb = Math.round(JSON.stringify(out).length / 1024);
console.log(`saved: public/data/seoul.json (${kb} KB)`);