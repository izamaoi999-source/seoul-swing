// seoul.json 슬림화: Small building thinning + height diversification + coordinate rounding
//
// OSM에 높이 정보가 없는 건물(기본 10m)이 대부분이라 도시가 편평해 보이는 문제와
// JSON 용량 문제를 한 번에 해결한다. 원본은 그대로 두고 파생본만 덮어쓴다.
//
// Usage: node tools/slim-seoul.mjs [in.json] [out.json]
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const IN = process.argv[2] || join(ROOT, 'public', 'data', 'seoul.json');
const OUT = process.argv[3] || IN;

const d = JSON.parse(readFileSync(IN, 'utf8'));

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
const rand = mulberry32(20261216);

// 위치 기반 결정론적 해시 (같은 건물 → 같은 높이)
function hash01(x, z) {
  let h = Math.imul(Math.round(x * 3), 374761393) ^ Math.imul(Math.round(z * 3), 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function areaOf(p) {
  let a = 0;
  const n = p.length / 2;
  for (let i = 0; i < n; i++) {
    const x1 = p[i * 2], z1 = p[i * 2 + 1];
    const j = ((i + 1) % n) * 2;
    a += x1 * p[j + 1] - p[j] * z1;
  }
  return Math.abs(a) / 2;
}

const kept = [];
let thinned = 0;
for (const b of d.buildings) {
  const area = areaOf(b.p);
  // 면적 기반 희소화: 작을수록 확률적으로 제거 (창고/가벽 등)
  if (area < 60 && rand() > 0.35) { thinned++; continue; }
  if (area < 150 && rand() > 0.8) { thinned++; continue; }

  // 높이 다양화: OSM에 높이 없던 건물(h=10)은 8~32m 랜덤 (위치 해시로 고정)
  let h = b.h;
  if (h === 10) {
    let cx = 0, cz = 0;
    for (let i = 0; i < b.p.length; i += 2) { cx += b.p[i]; cz += b.p[i + 1]; }
    cx /= b.p.length / 2; cz /= b.p.length / 2;
    h = 8 + hash01(cx, cz) * 24;
  }

  // 좌표 1m 반올림 (용량 절약)
  const p = new Array(b.p.length);
  for (let i = 0; i < b.p.length; i++) p[i] = Math.round(b.p[i]);
  kept.push({ p, h: Math.round(h), tower: b.tower });
}

d.buildings = kept;
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(d));
console.log(`buildings: ${d.buildings.length} (thinned ${thinned}), size: ${Math.round(JSON.stringify(d).length / 1024)} KB → ${OUT}`);