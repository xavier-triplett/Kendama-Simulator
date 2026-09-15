import RAPIER from '@dimforge/rapier3d-compat';
import { Vector3 } from 'three';
import { PHYSICS_UNITS_PER_METER, type MetricBody } from './physics-units';

type Bounds = { kenRadius: number; ballRadius: number; floorY: number };

/** Integrate nearby ken/ball contact in an inertial frame moving with the grip.
 * Rapier otherwise repeatedly sweeps the detailed bore through a nearly matching
 * kinematic motion. All collision geometry, CCD and solver intervals stay active.
 * This two-body optimization applies only while the fixed floor is unreachable.
 */
export class TranslationFrame {
  private readonly kenPosition = new Vector3();
  private readonly nextKen = new Vector3();
  private readonly ballPosition = new Vector3();
  private readonly shift = new Vector3();
  private readonly velocity = new Vector3();
  private readonly frameVelocity = new Vector3();
  private readonly savedForce = new Vector3();
  private readonly scratch = new Vector3();

  constructor(private readonly world: RAPIER.World, private readonly ken: MetricBody,
    private readonly ball: MetricBody, private readonly bounds: Bounds) {}

  /** Also used to bound a complete public tick before choosing its intervals. */
  canTranslate(dt: number, nextPosition: RAPIER.Vector = this.ken.nextTranslation(),
    nextRotation: RAPIER.Rotation = this.ken.nextRotation()): boolean {
    const { world, ken, ball, bounds } = this;
    // A queued external torque can change the contact-point speed during this
    // interval. Keep the ordinary world step instead of estimating that change.
    const torque = ball.raw.userTorque();
    if (torque.x !== 0 || torque.y !== 0 || torque.z !== 0) return false;
    this.kenPosition.copy(ken.translation());
    this.nextKen.copy(nextPosition);
    this.shift.copy(this.nextKen).sub(this.kenPosition);
    if (this.shift.lengthSq() < 1e-20) return false;
    this.ballPosition.copy(ball.translation());
    this.velocity.copy(ball.linvel());
    const rotation = ken.rotation();
    const dot = Math.min(1, Math.abs(rotation.x * nextRotation.x + rotation.y * nextRotation.y
      + rotation.z * nextRotation.z + rotation.w * nextRotation.w));
    const gripTravel = this.shift.length() + bounds.kenRadius * 2 * Math.acos(dot);
    const spin = ball.angvel();
    const gravity = Math.hypot(world.gravity.x, world.gravity.y, world.gravity.z) / PHYSICS_UNITS_PER_METER;
    this.savedForce.copy(ball.raw.userForce()).divideScalar(PHYSICS_UNITS_PER_METER);
    const acceleration = gravity + this.savedForce.length() / ball.mass();
    const incomingTravel = (this.velocity.length()
      + bounds.ballRadius * Math.hypot(spin.x, spin.y, spin.z)) * dt;
    // Include incident motion, motion transferred by a moving surface, gravity,
    // and the frame translation itself. Test both bodies' complete envelopes.
    const sweptTravel = incomingTravel + 2 * gripTravel + acceleration * dt * dt;
    const nearKen = this.ballPosition.distanceTo(this.kenPosition)
      <= bounds.kenRadius + bounds.ballRadius + sweptTravel + 0.003;
    const lowest = Math.min(this.ballPosition.y - bounds.ballRadius,
      this.kenPosition.y - bounds.kenRadius);
    return nearKen && lowest - sweptTravel > bounds.floorY + 0.01;
  }

  step(events?: RAPIER.EventQueue): boolean {
    const { world, ken, ball } = this;
    const dt = world.timestep;
    if (!this.canTranslate(dt)) { world.step(events); return false; }

    this.frameVelocity.copy(this.shift).divideScalar(dt);
    ken.setNextKinematicTranslation(this.kenPosition);
    ball.setLinvel(this.velocity.sub(this.frameVelocity), true);
    // Rapier damps the final velocity after integrating positions. Undo the
    // translated component with that same implicit damping factor on return.
    const damping = ball.raw.linearDamping();
    world.step(events);
    ball.setTranslation(this.scratch.copy(ball.translation()).add(this.shift), true);
    ken.setTranslation(this.scratch.copy(ken.translation()).add(this.shift), true);
    ken.setNextKinematicTranslation(this.nextKen);
    ball.setLinvel(this.scratch.copy(ball.linvel()).addScaledVector(this.frameVelocity, 1 / (1 + damping * dt)), true);
    // A rotating off-center ken also has a COM velocity; preserve that component.
    this.scratch.copy(ken.linvel()).add(this.frameVelocity);
    // Rapier ignores setLinvel on position-based kinematics. No integration
    // occurs during this temporary mode change; the prescribed poses stay fixed.
    ken.raw.setBodyType(RAPIER.RigidBodyType.KinematicVelocityBased, false);
    ken.setLinvel(this.scratch, true);
    ken.raw.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, false);
    world.propagateModifiedBodyPositionsToColliders();
    return true;
  }
}
