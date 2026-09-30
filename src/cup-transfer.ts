import { Quaternion, Vector3 } from 'three';
import { MODEL_DIMENSIONS as DIM } from './assembly';
import type { KendamaPhysics } from './physics';
import type { GripMotion } from './grip-motion';
import { CatchCushion } from './catch-cushion';

/** Toss from the current cup, turn the ken in flight, and receive the ball.
 * Following stops at cup contact so hand feedback cannot keep driving a roll.
 */
export class CupTransfer {
  private readonly cushion = new CatchCushion();
  private tick = 0;
  private stableTicks = 0;
  private readonly origin: Vector3;
  private readonly oldAngle: number;
  private readonly targetAngle: number;
  private readonly rim: Vector3;
  private readonly rimOffset: Vector3;
  private readonly radius: number;
  private readonly launchHeight: number;
  private readonly closeTick: number;
  private fixedTarget: Vector3 | null = null;
  ready = false;

  constructor(private readonly physics: KendamaPhysics, private readonly grip: GripMotion,
    to: 'small' | 'base') {
    this.origin = grip.position.clone();
    this.oldAngle = grip.angle;
    this.targetAngle = to === 'small' ? Math.PI / 2 : Math.PI;
    this.rim = new Vector3(...(to === 'small' ? DIM.smallCupRim : DIM.bottomCupRim));
    this.radius = to === 'small' ? DIM.smallCupRadius : DIM.bottomCupRadius;
    this.rimOffset = this.rim.clone().applyQuaternion(
      new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), this.targetAngle));
    this.launchHeight = to === 'small' ? 0.16 : 0.12;
    this.closeTick = to === 'small' ? 54 : 45;
  }

  advance(): void {
    const p = this.physics, grip = this.grip;
    const ball = new Vector3().copy(p.ball.translation());
    const velocity = new Vector3().copy(p.ball.linvel());
    const rim = this.rim.clone().applyQuaternion(p.ken.rotation()).add(p.ken.translation());
    const offset = ball.clone().sub(rim);
    const lateral = Math.hypot(offset.x, offset.z);
    const onCup = p.touchingKen() && lateral < 0.012 && offset.y > 0.014 && offset.y < 0.033;
    if (!this.fixedTarget && this.tick > 32 && Math.abs(grip.angle - this.targetAngle) < 0.02 && onCup) {
      this.fixedTarget = grip.position.clone();
    }
    this.stableTicks = onCup && lateral < 0.005 && velocity.length() < 0.05 ? this.stableTicks + 1 : 0;
    this.ready = this.fixedTarget !== null && this.stableTicks >= 72;

    if (this.fixedTarget) {
      grip.target.copy(this.fixedTarget);
      grip.targetAngle = this.targetAngle;
    } else if (this.tick < 8) {
      // A sudden liftoff jolts a 3D catch into an unrealistic tumble (the cup wall
      // isn't square to the push); plane mode has no out-of-plane spin to excite.
      const height = p.spatial ? this.launchHeight * Math.min(1, this.tick / 6) : this.launchHeight;
      grip.target.copy(this.origin).add(new Vector3(0, height, 0));
      grip.targetAngle = this.oldAngle;
    } else {
      grip.targetAngle = this.targetAngle;
      // Lead the freely flying ball by the hand smoother's response time.
      // Clearance leaves room for the complete ken while it rotates.
      const receivingHeight = this.rimOffset.y + Math.sqrt(DIM.ballRadius ** 2 - this.radius ** 2);
      const closing = Math.max(0, Math.min(1, (this.tick - 8 - this.closeTick + 16) / 16));
      const clearance = 0.145 + (receivingHeight - 0.145) * closing;
      grip.target.set(ball.x + velocity.x * 0.025 - this.rimOffset.x,
        Math.max(0.12, ball.y + velocity.y * 0.025 - clearance),
        ball.z + velocity.z * 0.025 - this.rimOffset.z);
    }
    const offsetAtCatch = this.rimOffset.clone().add(new Vector3(0,
      Math.sqrt(DIM.ballRadius ** 2 - this.radius ** 2), 0));
    this.cushion.command(p, grip, offsetAtCatch,
      this.tick > 28 && Math.abs(grip.angle - this.targetAngle) < 0.1, onCup);
    this.tick++;
  }
}
