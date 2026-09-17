/** A single physical bird catch from the selected drill's hanging reset. */
import { Vector3 } from 'three';
import { commandBirdLaunch, type BirdKind } from './bird-launch';
import { GripMotion } from './grip-motion';
import { STEP, type KendamaPhysics } from './physics';
import { stallSupported } from './stall-contact';

const DEMO_TICKS = 300;

export class BirdDemo {
  private readonly grip = new GripMotion();
  private tick = 0;
  finished = false;
  failed = false;

  constructor(private readonly physics: KendamaPhysics, private readonly kind: BirdKind) {
    this.grip.reset(physics.target, physics.targetAngle, physics.targetPitch, physics.targetYaw);
  }

  get label() { return this.kind === 'big' ? 'Big bird' : 'Small bird'; }

  advance(): void {
    if (this.finished || this.failed) return;
    if (this.tick === DEMO_TICKS) {
      const still = new Vector3().copy(this.physics.ball.linvel()).length() < 0.05;
      this.finished = still && stallSupported(this.physics, this.kind);
      this.failed = !this.finished;
      return;
    }
    commandBirdLaunch(this.tick, this.physics, this.grip, this.kind, true);
    if (!this.physics.spatial) this.grip.target.z = 0;
    this.grip.advance(STEP);
    this.physics.target.copy(this.grip.position);
    this.physics.targetAngle = this.grip.angle;
    this.physics.targetPitch = this.grip.pitch;
    this.physics.targetYaw = this.grip.yaw;
    this.tick++;
  }
}
