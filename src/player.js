import * as THREE from 'three';

// ============================================
// 플레이어: 스파이더맨풍 간략 캐릭터 + 물리 상수
// ============================================

export const PLAYER = {
  radius: 0.9,        // 충돌 구 반지름
  centerOffset: 1.1,  // 발바닥 기준 충돌 구 중심 높이
  runSpeed: 9,        // 달리기 속도 (m/s)
  runAccel: 40,
  airAccel: 11,       // 공중 제어 가속도
  jumpSpeed: 8.5,
  gravity: 15,
  maxSwingSpeed: 42,  // 스윙 최대 수평 속도
};

/**
 * 간단한 기하학 도형으로 만든 스파이더맨풍 캐릭터.
 * 정면은 +Z 방향.
 */
export function createPlayerMesh(scene) {
  const group = new THREE.Group();

  const red = new THREE.MeshLambertMaterial({ color: 0xc9352d });
  const blue = new THREE.MeshLambertMaterial({ color: 0x27408f });
  const white = new THREE.MeshLambertMaterial({ color: 0xf2f2f2, emissive: 0x777777 });

  // 몸통
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.42, 0.75, 4, 12), red);
  torso.position.y = 1.35;
  group.add(torso);

  // 머리
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.34, 16, 12), red);
  head.position.y = 2.3;
  head.scale.set(1, 1.08, 1.05);
  group.add(head);

  // 눈 (정면 +Z)
  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.1, 10, 8), white);
    eye.position.set(side * 0.14, 2.36, 0.26);
    eye.scale.set(1.35, 0.8, 0.45);
    group.add(eye);
  }

  // 팔: 어깨 피벗 + 팔 메시는 +Z 방향으로 뻗음 (lookAt으로 조준)
  function makeArm(side) {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.52, 1.82, 0);
    const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.12, 0.6, 4, 8), red);
    arm.rotation.x = Math.PI / 2; // Y축 → Z축
    arm.position.z = 0.42;
    pivot.add(arm);
    group.add(pivot);
    return pivot;
  }
  const rightArm = makeArm(1);
  const leftArm = makeArm(-1);

  // 다리: hip 피벗에서 -Y 방향으로 늘어짐
  function makeLeg(side) {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.2, 0.92, 0);
    const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.15, 0.55, 4, 8), blue);
    leg.position.y = -0.42;
    pivot.add(leg);
    group.add(pivot);
    return pivot;
  }
  const rightLeg = makeLeg(1);
  const leftLeg = makeLeg(-1);

  group.traverse((o) => {
    if (o.isMesh) o.castShadow = true;
  });
  scene.add(group);

  return { group, rightArm, leftArm, rightLeg, leftLeg };
}

/**
 * 캐릭터 메시 업데이트: 위치/방향/달리기 애니메이션/팔 조준
 * @param aimPoint 오른팔이 향할 세계 좌표 (시선 방향)
 */
export function updateCharacterVisual(m, state, aimPoint, dt, time) {
  m.group.position.copy(state.pos);

  // 방향: 지면에서 이동 중이면 속도 방향, 아니면 카메라 방향
  const hs = Math.hypot(state.vel.x, state.vel.z);
  const targetYaw =
    state.onGround && hs > 2 ? Math.atan2(state.vel.x, state.vel.z) : state.yaw;
  let diff = targetYaw - m.group.rotation.y;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  m.group.rotation.y += diff * Math.min(1, dt * 10);

  // 다리 animation
  const swing = state.onGround
    ? Math.sin(time * 11) * Math.min(1, hs / 6) * 0.65
    : 0.35;
  m.leftLeg.rotation.x = swing;
  m.rightLeg.rotation.x = -swing;

  // 오른팔: 거미줄에 붙어 있으면 앵커를 향하고, 아니면 시선 방향
  if (state.attached && state.anchor) {
    m.rightArm.lookAt(state.anchor);
  } else {
    m.rightArm.lookAt(aimPoint);
  }
  m.leftArm.rotation.x = -swing * 0.5 - 0.25;
}