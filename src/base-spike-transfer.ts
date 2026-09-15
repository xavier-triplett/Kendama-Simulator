import { Quaternion, Vector3 } from 'three';
import { MODEL_DIMENSIONS as DIM } from './assembly';
import type { GripMotion } from './grip-motion';
import type { KendamaPhysics } from './physics';
import profile from './tama-profile.json';

/** A physical base-cup toss followed by a half turn and a spike catch.
 * Reads the ball to aim the hand; only ordinary hand targets are changed.
 */
export class BaseSpikeTransfer {
  private readonly origin: Vector3;
  private readonly baseAngle: number;
  private readonly turnDirection: number;
  private readonly finishAngle: number;
  private tick = 0;
  private supportTicks = 0;
  private frozen: Vector3 | null = null;
  supported = false;
  ready = false;

  constructor(private readonly physics: KendamaPhysics, private readonly grip: GripMotion) {
    this.origin = grip.position.clone();
    this.baseAngle = grip.angle;
    this.turnDirection = Math.sign(this.baseAngle) || 1;
    this.finishAngle = this.baseAngle + this.turnDirection * Math.PI;
  }

  advance(): void {
    const p = this.physics, grip = this.grip;
    const ball = new Vector3().copy(p.ball.translation());
    const velocity = new Vector3().copy(p.ball.linvel());
    const tip = new Vector3(0, DIM.spikeTipY, 0).applyQuaternion(p.ken.rotation())
      .add(p.ken.translation()).sub(ball)
      .applyQuaternion(new Quaternion().copy(p.ball.rotation()).invert());
    const index = profile.bore.findIndex(([height]) => height / 1000 >= tip.y);
    let boreRadius = 0;
    if (index > 0) {
      const a = profile.bore[index - 1], b = profile.bore[index];
      boreRadius = (a[1] + (b[1] - a[1]) * (tip.y * 1000 - a[0]) / (b[0] - a[0])) / 1000;
    }
    this.supported = tip.y > DIM.ballHoleLipY + 0.004 && index > 0
      && Math.hypot(tip.x, tip.z) < boreRadius + 0.0004 && p.touchingKen();
    this.supportTicks = this.supported ? this.supportTicks + 1 : 0;
    if (this.supportTicks >= 6 && !this.frozen) this.frozen = grip.position.clone();
    this.ready = this.frozen !== null && this.supported && velocity.length() < 0.05;

    if (this.frozen) {
      grip.target.copy(this.frozen);
    } else if (this.tick < 12) {
      grip.target.copy(this.origin).add(new Vector3(0, 0.2, 0));
      grip.targetAngle = this.baseAngle;
    } else {
      const flightTick = this.tick - 12;
      if (flightTick >= 3) grip.targetAngle = this.finishAngle;
      const clearance = flightTick < 55 ? 0.145 : 0.0535;
      const side = this.turnDirection * 0.02 * Math.sin(Math.PI * Math.min(1, flightTick / 55));
      grip.target.copy(ball).addScaledVector(velocity, 0.025).add(new Vector3(side, -clearance, 0));
    }
    grip.target.y = Math.max(0.12, grip.target.y);
    this.tick++;
  }
}
