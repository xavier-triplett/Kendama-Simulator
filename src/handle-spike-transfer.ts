import { Quaternion, Vector3 } from 'three';
import { MODEL_DIMENSIONS as DIM } from './assembly';
import type { GripMotion } from './grip-motion';
import type { KendamaPhysics } from './physics';
import profile from './tama-profile.json';

/** Normal hand targets for a handle-stall toss and a quarter turn to the spike. */
export class HandleSpikeTransfer {
  private readonly origin: Vector3;
  private readonly startAngle: number;
  private readonly finishAngle: number;
  private tick = 0;
  private supportTicks = 0;
  private stableTicks = 0;
  private frozen: Vector3 | null = null;
  supported = false;
  ready = false;

  constructor(private readonly physics: KendamaPhysics, private readonly grip: GripMotion) {
    this.origin = grip.position.clone();
    this.startAngle = grip.angle;
    this.finishAngle = Math.round(this.startAngle / (2 * Math.PI)) * 2 * Math.PI;
  }

  advance(): void {
    const p = this.physics, grip = this.grip;
    const ball = new Vector3().copy(p.ball.translation());
    const velocity = new Vector3().copy(p.ball.linvel());
    const tip = new Vector3(0, DIM.spikeTipY, 0).applyQuaternion(p.ken.rotation())
      .add(p.ken.translation()).sub(ball)
      .applyQuaternion(new Quaternion().copy(p.ball.rotation()).invert());
    const index = profile.bore.findIndex(([y]) => y / 1000 >= tip.y);
    let radius = 0;
    if (index > 0) {
      const a = profile.bore[index - 1], b = profile.bore[index];
      radius = (a[1] + (b[1] - a[1]) * (tip.y * 1000 - a[0]) / (b[0] - a[0])) / 1000;
    }
    this.supported = index > 0 && tip.y > DIM.ballHoleLipY + 0.004
      && Math.hypot(tip.x, tip.z) < radius + 0.0004 && p.touchingKen();
    this.supportTicks = this.supported ? this.supportTicks + 1 : 0;
    this.stableTicks = this.supported && velocity.length() < 0.05 ? this.stableTicks + 1 : 0;
    if (this.supportTicks >= 6 && !this.frozen) this.frozen = grip.position.clone();
    this.ready = this.frozen !== null && this.stableTicks >= 72;

    if (this.frozen) grip.target.copy(this.frozen);
    else if (this.tick < 8) {
      grip.target.copy(this.origin).add(new Vector3(0, 0.12, 0));
      grip.targetAngle = this.startAngle;
    } else {
      grip.targetAngle = this.finishAngle;
      const clearance = this.tick - 8 < 35 ? 0.145 : 0.0535;
      grip.target.copy(ball).addScaledVector(velocity, 0.025).add(new Vector3(0, -clearance, 0));
    }
    grip.target.y = Math.max(0.12, grip.target.y);
    this.tick++;
  }
}
