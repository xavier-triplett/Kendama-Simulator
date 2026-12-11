import RAPIER from '@dimforge/rapier3d-compat';

// Keep millimeter collision features clear of the narrow phase's absolute
// tolerances. The application still uses meters, seconds, and kilograms.
export const PHYSICS_UNITS_PER_METER = 100;
const SCALE = PHYSICS_UNITS_PER_METER;
const scaled = (v: RAPIER.Vector, factor: number): RAPIER.Vector => ({
  x: v.x * factor, y: v.y * factor, z: v.z * factor,
});
export const toPhysicsVector = (v: RAPIER.Vector) => scaled(v, SCALE);
export const fromPhysicsVector = (v: RAPIER.Vector) => scaled(v, 1 / SCALE);

/** Explicit SI boundary around a Rapier body. Angles and masses need no scaling. */
export class MetricBody {
  constructor(readonly raw: RAPIER.RigidBody) {}
  get handle() { return this.raw.handle; }
  translation() { return fromPhysicsVector(this.raw.translation()); }
  nextTranslation() { return fromPhysicsVector(this.raw.nextTranslation()); }
  linvel() { return fromPhysicsVector(this.raw.linvel()); }
  principalInertia() { return scaled(this.raw.principalInertia(), 1 / SCALE ** 2); }
  rotation() { return this.raw.rotation(); }
  nextRotation() { return this.raw.nextRotation(); }
  angvel() { return this.raw.angvel(); }
  mass() { return this.raw.mass(); }
  isDynamic() { return this.raw.isDynamic(); }
  numColliders() { return this.raw.numColliders(); }
  collider(index: number) { return this.raw.collider(index); }
  setTranslation(v: RAPIER.Vector, wake: boolean) { this.raw.setTranslation(toPhysicsVector(v), wake); }
  setNextKinematicTranslation(v: RAPIER.Vector) { this.raw.setNextKinematicTranslation(toPhysicsVector(v)); }
  setLinvel(v: RAPIER.Vector, wake: boolean) { this.raw.setLinvel(toPhysicsVector(v), wake); }
  setRotation(q: RAPIER.Rotation, wake: boolean) { this.raw.setRotation(q, wake); }
  setNextKinematicRotation(q: RAPIER.Rotation) { this.raw.setNextKinematicRotation(q); }
  setAngvel(v: RAPIER.Vector, wake: boolean) { this.raw.setAngvel(v, wake); }
  applyImpulse(v: RAPIER.Vector, wake: boolean) { this.raw.applyImpulse(toPhysicsVector(v), wake); }
  applyTorqueImpulse(v: RAPIER.Vector, wake: boolean) { this.raw.applyTorqueImpulse(scaled(v, SCALE ** 2), wake); }
  addForce(v: RAPIER.Vector, wake: boolean) { this.raw.addForce(toPhysicsVector(v), wake); }
  addTorque(v: RAPIER.Vector, wake: boolean) { this.raw.addTorque(scaled(v, SCALE ** 2), wake); }
  resetForces(wake: boolean) { this.raw.resetForces(wake); }
  resetTorques(wake: boolean) { this.raw.resetTorques(wake); }
  recomputeMassPropertiesFromColliders() { this.raw.recomputeMassPropertiesFromColliders(); }
}

export function createMetricBody(world: RAPIER.World, desc: RAPIER.RigidBodyDesc) {
  desc.translation = toPhysicsVector(desc.translation);
  desc.linvel = toPhysicsVector(desc.linvel);
  desc.centerOfMass = toPhysicsVector(desc.centerOfMass);
  desc.principalAngularInertia = scaled(desc.principalAngularInertia, SCALE ** 2);
  return new MetricBody(world.createRigidBody(desc));
}

/** Collider handles and contact queries use engine units; body poses use SI. */
export function createMetricCollider(world: RAPIER.World, desc: RAPIER.ColliderDesc, body?: MetricBody) {
  const shape = desc.shape;
  if (shape instanceof RAPIER.Ball) {
    desc.shape = new RAPIER.Ball(shape.radius * SCALE);
  } else if (shape instanceof RAPIER.Cuboid) {
    const half = toPhysicsVector(shape.halfExtents);
    desc.shape = new RAPIER.Cuboid(half.x, half.y, half.z);
  } else if (shape instanceof RAPIER.ConvexPolyhedron) {
    desc.shape = new RAPIER.ConvexPolyhedron(Float32Array.from(shape.vertices, v => v * SCALE), shape.indices);
  } else {
    throw new Error(`Unsupported metric collider shape: ${shape.type}`);
  }
  desc.translation = toPhysicsVector(desc.translation);
  desc.centerOfMass = toPhysicsVector(desc.centerOfMass);
  desc.principalAngularInertia = scaled(desc.principalAngularInertia, SCALE ** 2);
  // All moving colliders specify mass or zero density; convert density as well
  // so a future SI density keeps the same mass at the larger coordinate scale.
  desc.density /= SCALE ** 3;
  desc.contactSkin *= SCALE;
  return world.createCollider(desc, body?.raw);
}
