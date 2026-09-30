import { Quaternion, Vector3 } from 'three';
import type { GripMotion } from './grip-motion';
import type { KendamaPhysics } from './physics';
import { stallRim, stallSupported } from './stall-contact';
import { CatchCushion } from './catch-cushion';

/** Toss from small bird onto the upper edge of the sideways base cup. */
export class HandleStallTransfer {
  private readonly cushion = new CatchCushion();
  private readonly origin: Vector3;
  private readonly startAngle: number;
  private readonly rim = stallRim('handle').applyQuaternion(
    new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 2));
  private readonly rimInBall = this.rim.clone().sub(new Vector3(0.0845, 0.0447, 0));
  private tick = 0;
  private contactTicks = 0;
  private stableTicks = 0;
  private frozen: Vector3 | null = null;
  supported = false;
  ready = false;

  constructor(private readonly physics: KendamaPhysics, private readonly grip: GripMotion,
    private readonly fromHanging = false) {
    this.origin = grip.position.clone();
    this.startAngle = grip.angle;
  }

  advance(): void {
    const p = this.physics, grip = this.grip;
    const ball = new Vector3().copy(p.ball.translation());
    const velocity = new Vector3().copy(p.ball.linvel());
    const offset = ball.clone().sub(p.ken.translation());
    this.supported = Math.abs(grip.angle - Math.PI / 2) < 0.02
      && offset.x > 0.075 && offset.x < 0.095 && offset.y > 0.038 && offset.y < 0.05
      && stallSupported(p, 'handle');
    this.contactTicks = this.supported ? this.contactTicks + 1 : 0;
    this.stableTicks = this.supported && velocity.length() < 0.05 ? this.stableTicks + 1 : 0;
    if (this.contactTicks >= 6 && !this.frozen) this.frozen = grip.position.clone();
    this.ready = this.frozen !== null && this.stableTicks >= 72;

    let launchTicks = 8;
    if (this.fromHanging) launchTicks = 78;
    if (this.frozen) grip.target.copy(this.frozen);
    else if (this.fromHanging && this.tick < 30) {
      grip.target.copy(this.origin);
      grip.targetAngle = this.startAngle;
    } else if (this.fromHanging && this.tick < 54) {
      grip.target.copy(this.origin).add(new Vector3(0, 0.4 * (this.tick - 29) / 24, 0));
      grip.targetAngle = this.startAngle;
    } else if (this.fromHanging && this.tick < launchTicks) {
      const progress = (this.tick - 53) / 24;
      grip.target.set(this.origin.x - 0.18 * Math.sin(Math.PI * progress) - 0.085 * progress,
        this.origin.y + 0.4 - 0.5 * progress, this.origin.z);
      grip.targetAngle = this.startAngle + (Math.PI / 2 - this.startAngle) * progress;
    } else if (!this.fromHanging && this.tick < launchTicks) {
      grip.target.copy(this.origin).add(new Vector3(0, 0.12, 0));
      grip.targetAngle = this.startAngle;
    } else {
      grip.targetAngle = Math.PI / 2;
      if (this.fromHanging) {
        grip.target.set(ball.x + velocity.x * 0.012 - 0.085,
          ball.y + velocity.y * 0.012 - 0.044, ball.z);
        if (this.tick - launchTicks < 12) grip.target.y = ball.y + velocity.y * 0.012 - 0.145;
      } else {
        // Aim the hand at the freely rotating opening. The same rim point must
        // enter that opening even when earlier stalls leave the ball slightly tilted.
        const rimAtCatch = this.rimInBall.clone().applyQuaternion(p.ball.rotation());
        grip.target.copy(ball).addScaledVector(velocity, 0.025).add(rimAtCatch).sub(this.rim);
        if (this.tick - launchTicks < 35) grip.target.y = ball.y + velocity.y * 0.025 - 0.145;
      }
    }
    grip.target.y = Math.max(0.12, grip.target.y);
    const offsetAtCatch = this.rim.clone().sub(this.rimInBall.clone().applyQuaternion(p.ball.rotation()));
    this.cushion.command(p, grip, offsetAtCatch,
      this.tick > (this.fromHanging ? 70 : 28) && Math.abs(grip.angle - Math.PI / 2) < 0.05,
      this.supported);
    this.tick++;
  }
}
