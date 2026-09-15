import { Quaternion, Vector3 } from 'three';
import type { GripMotion } from './grip-motion';
import type { KendamaPhysics } from './physics';
import { stallRim, stallSupported } from './stall-contact';

/** Toss from small bird onto the upper edge of the sideways base cup. */
export class HandleStallTransfer {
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

  constructor(private readonly physics: KendamaPhysics, private readonly grip: GripMotion) {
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

    if (this.frozen) grip.target.copy(this.frozen);
    else if (this.tick < 8) {
      grip.target.copy(this.origin).add(new Vector3(0, 0.12, 0));
      grip.targetAngle = this.startAngle;
    } else {
      grip.targetAngle = Math.PI / 2;
      // Aim the hand at the freely rotating opening. The same rim point must
      // enter that opening even when earlier stalls leave the ball slightly tilted.
      const rimAtCatch = this.rimInBall.clone().applyQuaternion(p.ball.rotation());
      grip.target.copy(ball).addScaledVector(velocity, 0.025).add(rimAtCatch).sub(this.rim);
      if (this.tick - 8 < 35) grip.target.y = ball.y + velocity.y * 0.025 - 0.145;
    }
    grip.target.y = Math.max(0.12, grip.target.y);
    this.tick++;
  }
}
