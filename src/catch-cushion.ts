/** Receive a free ball with the hand, then brake the receiver after contact. */
import { Vector3 } from 'three';
import type { GripMotion } from './grip-motion';
import { STEP, type KendamaPhysics } from './physics';

const RESPONSE_LEAD = 0.04;
const BRAKING_ACCELERATION = 20;
const TRACKING_SPEED = 0.3;

export class CatchCushion {
  private gap: number | null = null;
  private previousGrip: Vector3 | null = null;
  private readonly handVelocity = new Vector3();
  private brakingPosition: Vector3 | null = null;
  private readonly brakingVelocity = new Vector3();
  private frozenOffset: Vector3 | null = null;
  private stopped = false;
  private ticksHeld = 0;

  command(physics: KendamaPhysics, grip: GripMotion, receivingOffset: Vector3,
    eligible: boolean, supported: boolean): void {
    if (this.previousGrip) this.handVelocity.copy(grip.position).sub(this.previousGrip).divideScalar(STEP);
    this.previousGrip = grip.position.clone();
    const ball = new Vector3().copy(physics.ball.translation());
    const velocity = new Vector3().copy(physics.ball.linvel());
    const separation = ball.clone().sub(grip.position).sub(receivingOffset);
    if (this.gap === null && eligible && velocity.y < 0.15 && separation.y > -0.01
      && separation.y < 0.16) this.gap = Math.max(0, separation.y);
    if (this.gap === null) return;

    if (!this.brakingPosition && supported) {
      this.brakingPosition = grip.position.clone();
      this.brakingVelocity.copy(this.handVelocity);
      this.frozenOffset = receivingOffset.clone();
    }
    if (this.brakingPosition) {
      this.ticksHeld++;
      if (!this.stopped) {
        const speed = this.brakingVelocity.length();
        const nextSpeed = Math.max(0, speed - BRAKING_ACCELERATION * STEP);
        if (speed > 0) {
          this.brakingPosition.addScaledVector(this.brakingVelocity, STEP * (speed + nextSpeed) / (2 * speed));
          this.brakingVelocity.multiplyScalar(nextSpeed / speed);
        }
        this.stopped = nextSpeed === 0;
      }
      // Follow drift from the first-contact offset, not the live one, so a spinning
      // bore cannot drag the hand into resonance. A settled catch closes only a
      // share of the gap, leaving friction to bring the ball to rest.
      const drift = ball.clone().sub(this.frozenOffset!).sub(this.brakingPosition);
      if (this.ticksHeld >= 6) drift.multiplyScalar(0.1);
      const maxDrift = TRACKING_SPEED * STEP;
      if (drift.length() > maxDrift) drift.setLength(maxDrift);
      this.brakingPosition.add(drift);
      grip.target.copy(this.brakingPosition).addScaledVector(this.brakingVelocity, RESPONSE_LEAD);
      return;
    }

    const closingSpeed = Math.min(0.8, 0.2 + 8 * Math.max(0, this.gap - 0.012));
    this.gap = Math.max(-0.001, this.gap - closingSpeed * STEP);
    grip.target.copy(ball).sub(receivingOffset).addScaledVector(velocity, RESPONSE_LEAD);
    grip.target.y -= this.gap + 9.81 * RESPONSE_LEAD ** 2 / 4;
  }
}
