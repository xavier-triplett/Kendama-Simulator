/** A single physical bird catch from the selected drill's hanging reset. */
import { Quaternion, Vector3 } from 'three';
import { CatchCushion } from './catch-cushion';
import { commandBirdLaunch, type BirdKind } from './bird-launch';
import { GripMotion } from './grip-motion';
import { STEP, type KendamaPhysics } from './physics';
import { stallSupported } from './stall-contact';

const DEMO_TICKS = 300;

export class BirdDemo {
  private readonly grip = new GripMotion();
  private readonly cushion = new CatchCushion();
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
    const offset = new Vector3(this.kind === 'big' ? -0.035 : 0.035, 0.061, 0)
      .applyQuaternion(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), this.grip.targetAngle));
    this.cushion.command(this.physics, this.grip, offset, this.tick >= 70,
      this.tick >= 70 && stallSupported(this.physics, this.kind));
    if (!this.physics.spatial) this.grip.target.z = 0;
    this.grip.advance(STEP);
    this.physics.target.copy(this.grip.position);
    this.physics.targetAngle = this.grip.angle;
    this.physics.targetPitch = this.grip.pitch;
    this.physics.targetYaw = this.grip.yaw;
    this.tick++;
  }
}
