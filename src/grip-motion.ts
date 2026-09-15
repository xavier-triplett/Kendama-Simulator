import { Vector3 } from 'three';

// Mouse coordinates arrive as discrete pixels at a different rate than physics.
// Reconstruct continuous grip motion before asking the kinematic body to move.
// This filters player input only; ball forces never influence the held ken.
const RESPONSE = 50;

function smooth(value: number, velocity: number, target: number, dt: number): [number, number] {
  const offset = value - target;
  const c = velocity + RESPONSE * offset;
  const decay = Math.exp(-RESPONSE * dt);
  return [target + (offset + c * dt) * decay, (velocity - RESPONSE * c * dt) * decay];
}

export class GripMotion {
  readonly position = new Vector3();
  readonly target = new Vector3();
  angle = 0;
  targetAngle = 0;
  private velocity = new Vector3();
  private angularVelocity = 0;

  reset(position: Vector3, angle: number) {
    this.position.copy(position);
    this.target.copy(position);
    this.angle = this.targetAngle = angle;
    this.velocity.set(0, 0, 0);
    this.angularVelocity = 0;
  }

  advance(dt: number) {
    for (const axis of ['x', 'y', 'z'] as const) {
      [this.position[axis], this.velocity[axis]] = smooth(this.position[axis], this.velocity[axis], this.target[axis], dt);
    }
    [this.angle, this.angularVelocity] = smooth(this.angle, this.angularVelocity, this.targetAngle, dt);
    // End precisely at the commanded pose once the remaining motion is subpixel.
    // This avoids indefinitely creeping after the player has stopped.
    if (this.position.distanceToSquared(this.target) < 1e-14 && this.velocity.lengthSq() < 1e-12) {
      this.position.copy(this.target);
      this.velocity.set(0, 0, 0);
    }
    if (Math.abs(this.angle - this.targetAngle) < 1e-7 && Math.abs(this.angularVelocity) < 1e-6) {
      this.angle = this.targetAngle;
      this.angularVelocity = 0;
    }
  }
}
