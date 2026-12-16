// ============================================
// 입력 관리: 키보드/마우스(포인터 락) + 모바일 터치
//  - 터치 모드: 왼쪽 조이스틱(이동), 오른쪽 드래그(시점),
//    홀드 버튼(거미줄), 점프 / 줄길이 / 리셋 / 일시정지 버튼
// ============================================

/** 터치(코arse 포인터) 기기 여부 — main.js 성능 조정용 */
export const IS_TOUCH =
  'ontouchstart' in window ||
  (navigator.maxTouchPoints > 0 &&
    !!window.matchMedia &&
    window.matchMedia('(pointer: coarse)').matches);

const TOUCH_LOOK_MULT = 2.2; // 터치 드래그 → 마우스 감도 배율
const JOY_RADIUS = 56;       // 조이스틱 최대 변위(px)

export class Input {
  /**
   * @param {HTMLElement} domElement 포인터 락을 걸 캔버스
   */
  constructor(domElement) {
    this.domElement = domElement;
    this.keys = {};
    this.mouse = { dx: 0, dy: 0 };

    this.webHeld = false;
    this.webPressed = false;   // 이번 프레임에 누름
    this.webReleased = false;  // 이번 프레임에 뗌
    this.wheelDelta = 0;
    this.resetPressed = false;
    this.demoPressed = false;  // 자동 데모 토글 (T / 🎥 버튼)

    this.locked = false;
    this.onLockChange = null;  // (locked: boolean) => void

    this.touchMode = IS_TOUCH;
    this.joy = { x: 0, y: 0 }; // 조이스틱: x=오른쪽+, y=앞+
    this._mv = { x: 0, y: 0 }; // getMove() 재사용 객체

    window.addEventListener('keydown', (e) => {
      this.keys[e.code] = true;
      if (e.code === 'Space') e.preventDefault();
      if (e.code === 'KeyR') this.resetPressed = true;
      if (e.code === 'KeyT') this.demoPressed = true;
    });
    window.addEventListener('keyup', (e) => {
      this.keys[e.code] = false;
    });

    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === domElement;
      if (!this.locked) this.webHeld = false;
      this.onLockChange?.(this.locked);
    });

    document.addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      this.mouse.dx += e.movementX;
      this.mouse.dy += e.movementY;
    });

    domElement.addEventListener('mousedown', (e) => {
      if (e.button === 0 && this.locked) {
        this.webHeld = true;
        this.webPressed = true;
      }
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0 && this.webHeld) {
        this.webHeld = false;
        this.webReleased = true;
      }
    });

    domElement.addEventListener(
      'wheel',
      (e) => { this.wheelDelta += Math.sign(e.deltaY); },
      { passive: true }
    );

    if (this.touchMode) {
      document.body.classList.add('touch');
      this.wireTouch();
    }
  }

  requestLock() {
    this.domElement.requestPointerLock();
  }

  /** 터치 모드: 오버레이 탭으로 게임 시작 (포인터 락 불필요) */
  startTouch() {
    if (!this.touchMode) return;
    this.locked = true;
    this.onLockChange?.(true);
  }

  /** 터치 모드: ⏸ 버튼으로 일시정지 → 오버레이 다시 표시 */
  pauseTouch() {
    if (!this.touchMode || !this.locked) return;
    this.locked = false;
    this.webHeld = false;
    this.joy.x = 0;
    this.joy.y = 0;
    this.keys['Space'] = false;
    if (this._joyBase) this._joyBase.style.display = 'none';
    this.onLockChange?.(false);
  }

  /** 통합 이동 벡터(카메라 로컬): x=오른쪽+, y=앞+, 길이 ≤ 1 */
  getMove() {
    let x = (this.keys['KeyD'] ? 1 : 0) - (this.keys['KeyA'] ? 1 : 0);
    let y = (this.keys['KeyW'] ? 1 : 0) - (this.keys['KeyS'] ? 1 : 0);
    x += this.joy.x;
    y += this.joy.y;
    const l = Math.hypot(x, y);
    if (l > 1) { x /= l; y /= l; }
    this._mv.x = x;
    this._mv.y = y;
    return this._mv;
  }

  isDown(code) {
    return !!this.keys[code];
  }

  /** 매 프레임 마지막에 호출 — 일회성 플래그 리셋 */
  endFrame() {
    this.webPressed = false;
    this.webReleased = false;
    this.wheelDelta = 0;
    this.resetPressed = false;
    this.demoPressed = false;
    this.mouse.dx = 0;
    this.mouse.dy = 0;
  }

  // ============================================
  // 터치 UI 배선
  // ============================================
  wireTouch() {
    // Safari 제스처(핀치 zoom 등) 차단
    document.addEventListener('gesturestart', (e) => e.preventDefault());

    const $ = (id) => document.getElementById(id);

    // ---- 조이스틱: 왼쪽 구역 터치하신 곳에 생성 ----
    const joyZone = $('joy-zone');
    const joyBase = $('joy-base');
    const joyKnob = $('joy-knob');
    this._joyBase = joyBase;

    let joyId = null;
    let joyOX = 0, joyOY = 0;

    joyZone.addEventListener('touchstart', (e) => {
      if (joyId !== null) return;
      const t = e.changedTouches[0];
      joyId = t.identifier;
      joyOX = t.clientX;
      joyOY = t.clientY;
      joyBase.style.display = 'block';
      joyBase.style.left = joyOX + 'px';
      joyBase.style.top = joyOY + 'px';
      joyKnob.style.transform = 'translate(-50%, -50%)';
      e.preventDefault();
    }, { passive: false });

    joyZone.addEventListener('touchmove', (e) => {
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        if (t.identifier !== joyId) continue;
        let dx = t.clientX - joyOX;
        let dy = t.clientY - joyOY;
        const l = Math.hypot(dx, dy);
        if (l > JOY_RADIUS) {
          dx = (dx / l) * JOY_RADIUS;
          dy = (dy / l) * JOY_RADIUS;
        }
        joyKnob.style.transform =
          `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
        this.joy.x = dx / JOY_RADIUS;
        this.joy.y = -dy / JOY_RADIUS; // 위로 밀면 전진
      }
      e.preventDefault();
    }, { passive: false });

    const joyEnd = (e) => {
      for (let i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i].identifier !== joyId) continue;
        joyId = null;
        this.joy.x = 0;
        this.joy.y = 0;
        joyBase.style.display = 'none';
      }
    };
    joyZone.addEventListener('touchend', joyEnd);
    joyZone.addEventListener('touchcancel', joyEnd);

    // ---- 시점: 오른쪽(버튼 외) 드래그 ----
    const lookZone = $('look-zone');
    let lookId = null;
    let lookLX = 0, lookLY = 0;

    lookZone.addEventListener('touchstart', (e) => {
      if (lookId !== null) return;
      const t = e.changedTouches[0];
      lookId = t.identifier;
      lookLX = t.clientX;
      lookLY = t.clientY;
      e.preventDefault();
    }, { passive: false });

    lookZone.addEventListener('touchmove', (e) => {
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        if (t.identifier !== lookId) continue;
        this.mouse.dx += (t.clientX - lookLX) * TOUCH_LOOK_MULT;
        this.mouse.dy += (t.clientY - lookLY) * TOUCH_LOOK_MULT;
        lookLX = t.clientX;
        lookLY = t.clientY;
      }
      e.preventDefault();
    }, { passive: false });

    const lookEnd = (e) => {
      for (let i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i].identifier === lookId) lookId = null;
      }
    };
    lookZone.addEventListener('touchend', lookEnd);
    lookZone.addEventListener('touchcancel', lookEnd);

    // ---- 버튼 헬퍼: 터치 홀드 ----
    const hold = (el, onDown, onUp) => {
      el.addEventListener('touchstart', (e) => {
        e.preventDefault();
        onDown();
      }, { passive: false });
      el.addEventListener('touchend', (e) => {
        e.preventDefault();
        onUp?.();
      }, { passive: false });
      el.addEventListener('touchcancel', () => onUp?.());
    };

    // 거미줄: 홀드 = 쏘기, 뗌 = 놓기
    hold($('btn-web'),
      () => {
        if (this.locked && !this.webHeld) {
          this.webHeld = true;
          this.webPressed = true;
        }
      },
      () => {
        if (this.webHeld) {
          this.webHeld = false;
          this.webReleased = true;
        }
      });

    // 점프: Space 키와 동일한 경로
    hold($('btn-jump'),
      () => { this.keys['Space'] = true; },
      () => { this.keys['Space'] = false; });

    // 리셋
    hold($('btn-reset'), () => { this.resetPressed = true; });

    // 줄 길이 +/−: 탭 1칸, 홀드하면 반복
    const lenBtn = (el, dir) => {
      let delayTimer = null;
      let repeatTimer = null;
      el.addEventListener('touchstart', (e) => {
        e.preventDefault();
        this.wheelDelta += dir;
        delayTimer = setTimeout(() => {
          repeatTimer = setInterval(() => { this.wheelDelta += dir; }, 160);
        }, 380);
      }, { passive: false });
      const stop = () => {
        clearTimeout(delayTimer);
        clearInterval(repeatTimer);
      };
      el.addEventListener('touchend', (e) => { e.preventDefault(); stop(); }, { passive: false });
      el.addEventListener('touchcancel', stop);
    };
    lenBtn($('btn-rope-up'), +1);
    lenBtn($('btn-rope-down'), -1);

    // 일시정지
    $('btn-pause').addEventListener('touchstart', (e) => {
      e.preventDefault();
      this.pauseTouch();
    }, { passive: false });

    // 자동 데모 토글
    hold($('btn-demo'), () => { this.demoPressed = true; });
  }
}