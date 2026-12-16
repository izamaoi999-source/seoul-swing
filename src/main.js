import Phaser from 'phaser';

// ============================================
// 내 첫 웹 게임 — Phaser 4 스타터
// 방향키 / WASD로 초록 사각형을 움직여서
// Gold 코인 5개를 모두 모으세요!
// ============================================

const WIDTH = 800;
const HEIGHT = 600;
const TOTAL_COINS = 5;

class MainScene extends Phaser.Scene {
  constructor() {
    super('main');
  }

  create() {
    this.cameras.main.setBackgroundColor('#16213e');
    this.physics.world.setBounds(0, 0, WIDTH, HEIGHT);

    // --- 플레이어 (초록 사각형) ---
    this.player = this.add.rectangle(WIDTH / 2, HEIGHT - 80, 40, 40, 0x00ff88);
    this.physics.add.existing(this.player);
    this.player.body.setCollideWorldBounds(true);

    // --- 코인 (금색 원) ---
    this.score = 0;
    this.coins = this.physics.add.group();
    for (let i = 0; i < TOTAL_COINS; i++) {
      this.spawnCoin();
    }

    // --- 점수판 ---
    this.scoreText = this.add
      .text(16, 16, `코인: 0 / ${TOTAL_COINS}`, {
        fontSize: '24px',
        fontFamily: 'sans-serif',
        color: '#ffffff',
      })
      .setDepth(10);

    // --- 조작 안내 ---
    this.add
      .text(WIDTH / 2, HEIGHT - 20, '방향키 또는 WASD로 이동! 코인을 모두 모으세요', {
        fontSize: '16px',
        color: '#8899aa',
      })
      .setOrigin(0.5);

    // --- 충돌: 플레이어 vs 코인 ---
    this.physics.add.overlap(this.player, this.coins, this.collectCoin, undefined, this);

    // --- 입력 ---
    this.cursors = this.input.keyboard.createCursorKeys();
    this.wasd = this.input.keyboard.addKeys('W,A,S,D');
  }

  spawnCoin() {
    const x = Phaser.Math.Between(50, WIDTH - 50);
    const y = Phaser.Math.Between(50, HEIGHT - 150);
    const coin = this.add.circle(x, y, 12, 0xffd700);
    // 코인이 천천히 반짝이게 애니메이션
    this.tweens.add({
      targets: coin,
      scale: 1.25,
      duration: 600,
      yoyo: true,
      repeat: -1,
      ease: 'Sine.inOut',
    });
    this.coins.add(coin);
  }

  collectCoin(player, coin) {
    coin.destroy();
    this.score++;
    this.scoreText.setText(`코인: ${this.score} / ${TOTAL_COINS}`);

    if (this.score >= TOTAL_COINS) {
      this.add
        .text(WIDTH / 2, HEIGHT / 2, '🎉 모두 모았어요!\nF5를 눌러 다시 시작', {
          fontSize: '40px',
          align: 'center',
          color: '#ffd700',
          fontStyle: 'bold',
        })
        .setOrigin(0.5)
        .setDepth(20);
    }
  }

  update() {
    const speed = 260;
    this.player.body.setVelocity(0);

    if (this.cursors.left.isDown || this.wasd.A.isDown) {
      this.player.body.setVelocityX(-speed);
    } else if (this.cursors.right.isDown || this.wasd.D.isDown) {
      this.player.body.setVelocityX(speed);
    }

    if (this.cursors.up.isDown || this.wasd.W.isDown) {
      this.player.body.setVelocityY(-speed);
    } else if (this.cursors.down.isDown || this.wasd.S.isDown) {
      this.player.body.setVelocityY(speed);
    }
  }
}

const config = {
  type: Phaser.AUTO,
  width: WIDTH,
  height: HEIGHT,
  parent: 'game-container',
  backgroundColor: '#16213e',
  physics: {
    default: 'arcade',
    arcade: {
      debug: false, // 충돌 박스 보려면 true
    },
  },
  scene: [MainScene],
};

new Phaser.Game(config);