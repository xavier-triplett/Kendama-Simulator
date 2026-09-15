import { Quaternion, Vector3 } from 'three';
import { MODEL_DIMENSIONS as DIM } from './assembly';
import { BALL_ANCHOR, KEN_ANCHOR, STEP, type KendamaPhysics } from './physics';
import { GripMotion } from './grip-motion';
import { CupTransfer } from './cup-transfer';
import { BaseSpikeTransfer } from './base-spike-transfer';

export const CUP_SEQUENCE_LABELS = ['Big cup', 'Small cup', 'Base cup', 'Spike'] as const;
const STAGE_TICKS = 240;

/** One uninterrupted, grip-only sequence from the ordinary hanging reset.
 * Receivers follow the airborne ball, then hold still after physical contact.
 * Every command passes through the same hand-motion limits used by the player.
 */
export class CupSequence {
  private readonly grip = new GripMotion();
  private stage = 0;
  private tick = 0;
  private transfer: CupTransfer | BaseSpikeTransfer | null = null;
  readonly completedStages: string[] = [];
  finished = false;
  failed = false;

  constructor(private readonly physics: KendamaPhysics) {
    this.grip.reset(physics.target, physics.targetAngle, physics.targetPitch, physics.targetYaw);
  }

  get label() { return CUP_SEQUENCE_LABELS[this.stage]; }

  private cupSupported(): boolean {
    const rims = [DIM.bigCupRim, DIM.smallCupRim, DIM.bottomCupRim];
    const normals = [new Vector3(-1, 0, 0), new Vector3(1, 0, 0), new Vector3(0, -1, 0)];
    const rotation = new Quaternion().copy(this.physics.ken.rotation());
    const normal = normals[this.stage].applyQuaternion(rotation);
    const rim = new Vector3(...rims[this.stage]).applyQuaternion(rotation).add(this.physics.ken.translation());
    const offset = new Vector3().copy(this.physics.ball.translation()).sub(rim);
    const height = offset.dot(normal);
    return normal.y > 0.99 && height > 0.015 && height < DIM.ballRadius
      && offset.addScaledVector(normal, -height).length() < 0.004
      && new Vector3().copy(this.physics.ball.linvel()).length() < 0.05
      && this.physics.touchingKen();
  }

  advance(): void {
    if (this.finished || this.failed) return;
    if (this.tick === STAGE_TICKS) {
      // Observe the final physics step before recording the completed catch.
      this.transfer?.advance();
      const supported = this.stage === 0 ? this.cupSupported()
        : this.transfer?.ready && (this.stage === 3 || this.cupSupported());
      if (!supported) { this.failed = true; return; }
      this.completedStages.push(this.label);
      if (this.stage === 3) { this.finished = true; return; }
      this.stage++;
      this.tick = 0;
      this.transfer = this.stage === 3
        ? new BaseSpikeTransfer(this.physics, this.grip)
        : new CupTransfer(this.physics, this.grip, this.stage === 1 ? 'small' : 'base');
    }
    if (this.stage === 0) this.firstCup();
    else this.transfer!.advance();
    if (!this.physics.spatial) this.grip.target.z = 0;
    this.grip.advance(STEP);
    this.physics.target.copy(this.grip.position);
    this.physics.targetAngle = this.grip.angle;
    this.physics.targetPitch = this.grip.pitch;
    this.physics.targetYaw = this.grip.yaw;
    this.tick++;
  }

  private firstCup(): void {
    let x = 0, y = 0.45, roll = 0;
    if (this.tick >= 30 && this.tick < 54) {
      y = 0.45 + 0.4 * (this.tick - 29) / 24;
    } else if (this.tick >= 54 && this.tick < 78) {
      const progress = (this.tick - 53) / 24;
      const clearance = this.physics.spatial ? 0.13 : 0.16;
      x = clearance * Math.sin(Math.PI * progress) - DIM.saradoY * progress;
      y = 0.85 - 0.5 * progress;
      roll = -Math.PI / 2 * progress;
    } else if (this.tick >= 78) {
      x = -DIM.saradoY; y = 0.35; roll = -Math.PI / 2;
    }
    const progress = Math.max(0, Math.min(1, (this.tick - 53) / 24));
    const depth = this.physics.spatial ? (KEN_ANCHOR.z - BALL_ANCHOR.z) * progress : 0;
    this.grip.target.set(x, y + (this.physics.resetHeight - 0.45), depth);
    this.grip.targetAngle = roll;
  }
}
