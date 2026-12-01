import { Quaternion, Vector3 } from 'three';
import type { KendamaPhysics } from './physics';
import type { GripMotion } from './grip-motion';
import { stallRim, stallSupported } from './stall-contact';
import { CatchCushion } from './catch-cushion';

const RECEIVING_ROLL = 0.3;
const LAUNCH_TICKS = 8;
const CLEARANCE_TICKS = 40;

/** Loft from the big bird onto the small cup's upper bevel.
 * The hand follows the free ball during flight and then stays still once the
 * measured cup rim is inside the opening and supporting the ball. Every target
 * goes through the player's ordinary GripMotion; the ball is never modified.
 */
export class SmallBirdTransfer {
  private readonly cushion = new CatchCushion();
  private tick = 0;
  private contactTicks = 0;
  private settledTicks = 0;
  private readonly origin: Vector3;
  private readonly startingRoll: number;
  private readonly receivingOffset = new Vector3(0.035, 0.061, 0)
    .applyQuaternion(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), RECEIVING_ROLL));
  private readonly receivingRim = stallRim('small')
    .applyQuaternion(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), RECEIVING_ROLL));
  private readonly rimInBall = this.receivingRim.clone().sub(this.receivingOffset);
  private fixedTarget: Vector3 | undefined;
  ready = false;
  airborneTicks = 0;

  constructor(private readonly physics: KendamaPhysics, private readonly grip: GripMotion) {
    this.origin = grip.position.clone();
    this.startingRoll = grip.angle;
  }

  advance(): void {
    const physics = this.physics, grip = this.grip;
    const ball = physics.ball.translation(), velocity = physics.ball.linvel();
    const local = new Vector3().copy(ball).sub(physics.ken.translation())
      .applyQuaternion(new Quaternion().copy(physics.ken.rotation()).invert());
    const touching = physics.touchingKen();
    if (!touching) this.airborneTicks++;
    const seated = touching && Math.abs(grip.angle - RECEIVING_ROLL) < 0.02
      && local.x > 0.028 && local.x < 0.044 && local.y > 0.051 && local.y < 0.073
      && Math.abs(local.z) < 0.006 && stallSupported(physics, 'small');
    this.contactTicks = seated ? this.contactTicks + 1 : 0;
    if (seated) {
      const speed = Math.hypot(velocity.x, velocity.y, velocity.z);
      this.settledTicks = speed < 0.05 ? this.settledTicks + 1 : 0;
    } else this.settledTicks = 0;
    if (!this.fixedTarget && this.tick > LAUNCH_TICKS + 20 && this.contactTicks >= 6) {
      this.fixedTarget = grip.position.clone();
    }
    this.ready = !!this.fixedTarget && this.settledTicks >= 72;

    if (this.fixedTarget) {
      grip.target.copy(this.fixedTarget);
    } else if (this.tick < LAUNCH_TICKS) {
      grip.target.copy(this.origin).add(new Vector3(0, 0.12, 0));
    } else {
      const rimOffset = this.rimInBall.clone().applyQuaternion(physics.ball.rotation()).sub(this.receivingRim);
      const clearance = this.tick - LAUNCH_TICKS < CLEARANCE_TICKS ? 0.145 : -rimOffset.y;
      // Compensate for the hand smoother while keeping clearance over the spike
      // during the transfer. Closing the gap lets the bevel enter the real hole.
      // Aim the measured rim into the ball's actual hole orientation. A small
      // tilt remaining from the previous bird must not put the rim beside it.
      grip.target.set(ball.x + velocity.x * 0.025 + rimOffset.x,
        Math.max(0.12, ball.y + velocity.y * 0.025 - clearance),
        ball.z + velocity.z * 0.025 + rimOffset.z);
    }
    grip.targetAngle = this.tick < LAUNCH_TICKS ? this.startingRoll : RECEIVING_ROLL;
    const offsetAtCatch = this.receivingRim.clone()
      .sub(this.rimInBall.clone().applyQuaternion(physics.ball.rotation()));
    this.cushion.command(physics, grip, offsetAtCatch,
      this.tick > LAUNCH_TICKS + 20 && Math.abs(grip.angle - RECEIVING_ROLL) < 0.05,
      stallSupported(physics, 'small'));
    this.tick++;
  }
}
