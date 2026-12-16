import * as THREE from 'three';
import { PLAYER } from './player.js';

// ============================================
// 거미줄 스윙 시스템
//  - 조준선 레이캐스트로 빌딩에 앵커링
//  - 진자(rope) 제약으로 스윙 물리
//  - 줄이 느슨할 때 처지는(sag) 커브 렌더링
// ============================================

const MAX_WEB = 150; // 거미줄 최대 사거리
const UP = new THREE.Vector3(0, 1, 0);
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _zero2 = new THREE.Vector2(0, 0);

export class WebController {
  constructor(scene, camera, city, state) {
    this.camera = camera;
    this.city = city;
    this.state = state;

    this.anchor = null; // THREE.Vector3 | null
    this.length = 0;    // 줄 길이
    this.grow = 1;      // 0→1 줄 뻗어 나가는 애니메이션

    this.raycaster = new THREE.Raycaster();
    this.raycaster.far = MAX_WEB;

    // 줄 (12 분할 베지어 커브)
    const ropeGeo = new THREE.BufferGeometry();
    ropeGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array(12 * 3), 3)
    );
    this.rope = new THREE.Line(
      ropeGeo,
      new THREE.LineBasicMaterial({ color: 0xf8f8f8, transparent: true, opacity: 0.95 })
    );
    this.rope.frustumCulled = false;
    this.rope.visible = false;
    scene.add(this.rope);

    // 빗나갔을 때 보여줄 짧은 줄 애니메이션
    const missGeo = new THREE.BufferGeometry();
    missGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
    this.missLine = new THREE.Line(
      missGeo,
      new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.7 })
    );
    this.missLine.frustumCulled = false;
    this.missLine.visible = false;
    scene.add(this.missLine);
    this.missT = -1;
    this.missDir = new THREE.Vector3();

    this.onAttach = null;
    this.onMiss = null;
  }

  /** 오른팔 위치 (줄의 시작점) */
  handPos(out) {
    const s = this.state;
    // right 벡터 = (cos yaw, 0, -sin yaw)
    out.set(
      s.pos.x + Math.cos(s.yaw) * 0.45,
      s.pos.y + 1.75,
      s.pos.z - Math.sin(s.yaw) * 0.45
    );
    return out;
  }

  /** 화면 중앙(조준선)으로 레이캐스트 → 빌딩 맞히면 앵커링 */
  tryAttach() {
    if (this.anchor) return;
    this.raycaster.setFromCamera(_zero2, this.camera);
    const hits = this.raycaster.intersectObjects(this.city.swingTargets, false);
    // 사거리 내이면서 발보다 너무 아래에 없는 첫 번째 히트
    const hit = hits.find(
      (h) => h.distance <= MAX_WEB && h.point.y > this.state.pos.y - 4
    );
    if (hit) {
      this.anchor = hit.point.clone();
      this.handPos(_v1);
      this.length = THREE.MathUtils.clamp(_v1.distanceTo(this.anchor), 6, MAX_WEB);
      this.grow = 0;
      this.onAttach?.();
    } else {
      this.missT = 0;
      this.missDir.copy(this.raycaster.ray.direction);
      this.onMiss?.();
    }
  }

  release() {
    if (!this.anchor) return;
    this.anchor = null;
    this.rope.visible = false;
  }

  /** 휠로 줄 길이 조절 */
  adjustLength(delta) {
    if (this.anchor) {
      this.length = THREE.MathUtils.clamp(this.length + delta, 6, MAX_WEB);
    }
  }

  /**
   * 진자 제약 — 매 프레임 integrate 후 호출.
   * 줄보다distance 벗어나면 구 표면으로 투영 + 반경 방향 속도 제거
   */
  applySwing(dt) {
    if (!this.anchor) return;
    this.grow = Math.min(1, this.grow + dt * 9);

    const s = this.state;
    const center = _v1.copy(s.pos);
    center.y += PLAYER.centerOffset;

    const d = _v2.copy(center).sub(this.anchor);
    const dist = d.length();

    if (this.grow >= 1 && dist > this.length) {
      const n = d.divideScalar(dist); // 앵커→플레이어 단위 벡터
      // 구 표면으로 투영
      center.copy(this.anchor).addScaledVector(n, this.length);
      s.pos.copy(center);
      s.pos.y -= PLAYER.centerOffset;

      // 바깥 방향(-radial) 속도 제거 → 자연스러운 진자 운동
      const radial = s.vel.dot(n);
      if (radial > 0) s.vel.addScaledVector(n, -radial);

      // 자동 펌핑: 스윙 방향으로 은은한 가감속 (발버디는 느낌)
      const hs = Math.hypot(s.vel.x, s.vel.z);
      if (hs > 1 && hs < PLAYER.maxSwingSpeed) {
        s.vel.x += (s.vel.x / hs) * 4.5 * dt;
        s.vel.z += (s.vel.z / hs) * 4.5 * dt;
      }
    }
  }

  /** 줄 메시 업데이트 (매 프레임) */
  updateVisuals(dt) {
    // 빗나간 줄 애니메이션: 뻗었다가 되돌아옴
    if (this.missT >= 0) {
      this.missT += dt * 5;
      if (this.missT >= 1) {
        this.missT = -1;
        this.missLine.visible = false;
      } else {
        this.handPos(_v1);
        const len = 26 * Math.sin(this.missT * Math.PI);
        _v2.copy(_v1).addScaledVector(this.missDir, len);
        const posAttr = this.missLine.geometry.attributes.position;
        posAttr.setXYZ(0, _v1.x, _v1.y, _v1.z);
        posAttr.setXYZ(1, _v2.x, _v2.y, _v2.z);
        posAttr.needsUpdate = true;
        this.missLine.visible = true;
      }
    }

    if (!this.anchor) {
      this.rope.visible = false;
      return;
    }
    this.rope.visible = true;

    this.handPos(_v1);
    // grow 애니메이션: 손 → 앵커 사이를 점점 채움
    _v3.copy(_v1).lerp(this.anchor, this.grow);

    // slack(이완)이 있으면 가운데가 처짐 (sag)
    const slack =
      Math.max(0, this.length - _v1.distanceTo(this.anchor)) * 0.3 + 0.35;
    _v4.copy(_v1).add(_v3).multiplyScalar(0.5);
    _v4.y -= slack;

    const curve = new THREE.QuadraticBezierCurve3(
      _v1.clone(),
      _v4.clone(),
      _v3.clone()
    );
    this.rope.geometry.setFromPoints(curve.getPoints(11));
  }
}