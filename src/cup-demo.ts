/** A single physical cup catch from the selected drill's presented reset. */
import { Vector3 } from 'three';
import { MODEL_DIMENSIONS as DIM } from './assembly';
import { CatchCushion } from './catch-cushion';
import { cupFeature, cupSupported, type CupKind } from './cup-contact';
import { GripMotion } from './grip-motion';
import { STEP, type KendamaPhysics } from './physics';

const DEMO_TICKS = 300;
const TARGETS: Record<CupKind, { x: number; y: number; clearance: number }> = {
  big: { x: 0.02, y: 0.4, clearance: 0.2 },
  small: { x: 0, y: 0.45, clearance: 0.16 },
  base: { x: 0, y: 0.34, clearance: 0.16 },
};

export class CupDemo {
  private readonly grip = new GripMotion();
  private readonly cushion = new CatchCushion();
  private tick = 0;
  finished = false;
  failed = false;

  constructor(private readonly physics: KendamaPhysics, private readonly kind: CupKind) {
    this.grip.reset(physics.target, physics.targetAngle, physics.targetPitch, physics.targetYaw);
  }

  get label() {
    if (this.kind === 'big') return 'Big cup';
    if (this.kind === 'small') return 'Small cup';
    return 'Base cup';
  }

  advance(): void {
    if (this.finished || this.failed) return;
    if (this.tick === DEMO_TICKS) {
      const still = new Vector3().copy(this.physics.ball.linvel()).length() < 0.05;
      this.finished = still && cupSupported(this.physics, this.kind, 0.08);
      this.failed = !this.finished;
      return;
    }
    const target = TARGETS[this.kind];
    const progress = Math.max(0, Math.min(1, (this.tick - 53) / 24));
    let x = 0;
    let y = 0.45;
    if (this.tick >= 30 && this.tick < 54) {
      y += 0.4 * (this.tick - 29) / 24;
    } else if (this.tick >= 54 && this.tick < 78) {
      x = target.clearance * Math.sin(Math.PI * progress) + target.x * progress;
      y = 0.85 + (target.y - 0.85) * progress;
    } else if (this.tick >= 78) {
      x = target.x;
      y = target.y;
    }
    this.grip.target.set(x, y + (this.physics.resetHeight - 0.45), 0);
    this.grip.targetAngle = this.physics.targetAngle;
    const { rim, normal } = cupFeature(this.physics, this.kind);
    let radius = DIM.bottomCupRadius;
    if (this.kind === 'big') radius = DIM.bigCupRadius;
    else if (this.kind === 'small') radius = DIM.smallCupRadius;
    const offset = rim.sub(this.physics.ken.translation())
      .addScaledVector(normal, Math.sqrt(DIM.ballRadius ** 2 - radius ** 2));
    this.cushion.command(this.physics, this.grip, offset, this.tick >= 70,
      this.tick >= 70 && this.physics.touchingKen());
    this.grip.advance(STEP);
    this.physics.target.copy(this.grip.position);
    this.physics.targetAngle = this.grip.angle;
    this.physics.targetPitch = this.grip.pitch;
    this.physics.targetYaw = this.grip.yaw;
    this.tick++;
  }
}
