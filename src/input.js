// ============================================
// 키보드 / 마우스 입력 관리 (포인터 락 포함)
// ============================================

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

    this.locked = false;
    this.onLockChange = null;  // (locked: boolean) => void

    window.addEventListener('keydown', (e) => {
      this.keys[e.code] = true;
      if (e.code === 'Space') e.preventDefault();
      if (e.code === 'KeyR') this.resetPressed = true;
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
  }

  requestLock() {
    this.domElement.requestPointerLock();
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
    this.mouse.dx = 0;
    this.mouse.dy = 0;
  }
}