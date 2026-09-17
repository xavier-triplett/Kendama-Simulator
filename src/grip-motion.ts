import { Vector3 } from 'three';

// Mouse coordinates arrive as discrete pixels at a different rate than physics.
// Reconstruct continuous grip motion before asking the kinematic body to move.
// This filters player input only; ball forces never influence the held ken.
const RESPONSE = 50;
export const MAX_GRIP_SPEED = 3.5;
export const MAX_GRIP_ACCELERATION = 60;
export const MAX_GRIP_ANGULAR_SPEED = 8;

function smooth(value: number, velocity: number, target: number, dt: number, response = RESPONSE): [number, number] {
  const offset = value - target;
  const c = velocity + response * offset;
  const decay = Math.exp(-response * dt);
  return [target + (offset + c * dt) * decay, (velocity - response * c * dt) * decay];
}

export class GripMotion {
  readonly position = new Vector3();
  readonly target = new Vector3();
  angle = 0;
  targetAngle = 0;
  pitch = 0;
  targetPitch = 0;
  yaw = 0;
  targetYaw = 0;
  private velocity = new Vector3();
  private commandVelocity = new Vector3();
  private angularVelocity = 0;
  private pitchVelocity = 0;
  private yawVelocity = 0;

  stopTranslation(axis: 'x' | 'y' | 'z') {
    this.target[axis] = this.position[axis];
    this.velocity[axis] = 0;
    this.commandVelocity[axis] = 0;
  }

  stopRotation(axis: 'roll' | 'pitch' | 'yaw') {
    if (axis === 'roll') { this.targetAngle = this.angle; this.angularVelocity = 0; }
    if (axis === 'pitch') { this.targetPitch = this.pitch; this.pitchVelocity = 0; }
    if (axis === 'yaw') { this.targetYaw = this.yaw; this.yawVelocity = 0; }
  }

  reset(position: Vector3, angle: number, pitch = 0, yaw = 0) {
    this.position.copy(position);
    this.target.copy(position);
    this.angle = this.targetAngle = angle;
    this.velocity.set(0, 0, 0);
    this.commandVelocity.set(0, 0, 0);
    this.angularVelocity = 0;
    this.pitch = this.targetPitch = pitch;
    this.yaw = this.targetYaw = yaw;
    this.pitchVelocity = this.yawVelocity = 0;
  }

  advance(dt: number, angularSpeedScale = 1) {
    if (dt <= 0) return;
    const previous = this.position.clone();
    const oldAngles = new Vector3(this.angle, this.pitch, this.yaw);
    for (const axis of ['x', 'y', 'z'] as const) {
      [this.position[axis], this.velocity[axis]] = smooth(this.position[axis], this.velocity[axis], this.target[axis], dt);
    }
    const angularResponse = RESPONSE * angularSpeedScale;
    [this.angle, this.angularVelocity] = smooth(
      this.angle, this.angularVelocity, this.targetAngle, dt, angularResponse);
    [this.pitch, this.pitchVelocity] = smooth(
      this.pitch, this.pitchVelocity, this.targetPitch, dt, angularResponse);
    [this.yaw, this.yawVelocity] = smooth(
      this.yaw, this.yawVelocity, this.targetYaw, dt, angularResponse);
    // A cursor jump must not command a supersonic hand. Bound the user's grip,
    // preserving the ball's ordinary collision response and free momentum.
    const displacement = this.position.clone().sub(previous);
    if (displacement.length() > MAX_GRIP_SPEED * dt) {
      displacement.setLength(MAX_GRIP_SPEED * dt);
      this.position.copy(previous).add(displacement);
      this.velocity.copy(displacement).divideScalar(dt);
    }
    // Bound changes in the velocity actually sent to the held body. A speed
    // limit alone permits an abrupt reversal to pump excessive energy through
    // the taut string. This shapes the hand command, without altering the ball.
    const nextVelocity = this.position.clone().sub(previous).divideScalar(dt);
    const velocityChange = nextVelocity.clone().sub(this.commandVelocity);
    if (velocityChange.length() > MAX_GRIP_ACCELERATION * dt) {
      velocityChange.setLength(MAX_GRIP_ACCELERATION * dt);
      nextVelocity.copy(this.commandVelocity).add(velocityChange);
      this.position.copy(previous).addScaledVector(nextVelocity, dt);
      this.velocity.copy(nextVelocity);
    }
    const turn = new Vector3(this.angle, this.pitch, this.yaw).sub(oldAngles);
    // Euler axes can reinforce one another when pitched. The sum of their
    // absolute turns bounds the actual orientation change at every pose.
    const turnBound = Math.abs(turn.x) + Math.abs(turn.y) + Math.abs(turn.z);
    const maximumTurn = MAX_GRIP_ANGULAR_SPEED * angularSpeedScale * dt;
    if (turnBound > maximumTurn) {
      turn.multiplyScalar(maximumTurn / turnBound);
      this.angle = oldAngles.x + turn.x;
      this.pitch = oldAngles.y + turn.y;
      this.yaw = oldAngles.z + turn.z;
      this.angularVelocity = turn.x / dt;
      this.pitchVelocity = turn.y / dt;
      this.yawVelocity = turn.z / dt;
    }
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
    if (Math.abs(this.pitch - this.targetPitch) < 1e-7 && Math.abs(this.pitchVelocity) < 1e-6) {
      this.pitch = this.targetPitch;
      this.pitchVelocity = 0;
    }
    if (Math.abs(this.yaw - this.targetYaw) < 1e-7 && Math.abs(this.yawVelocity) < 1e-6) {
      this.yaw = this.targetYaw;
      this.yawVelocity = 0;
    }
    this.commandVelocity.copy(this.position).sub(previous).divideScalar(dt);
  }
}
