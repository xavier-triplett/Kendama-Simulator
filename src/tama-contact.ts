import RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';
import { MODEL_DIMENSIONS as DIM } from './assembly';
import measured from './tama-profile.json';
import { createMetricCollider, PHYSICS_UNITS_PER_METER as SCALE, type MetricBody } from './physics-units';

const PROFILE = measured.bore.map(([y, radius]) => [y / 1000, radius / 1000]);
const LIP_MARGIN = 0.0003;
// Opposing membership/filter masks select exactly one representation of each
// ball/surface contact. Native groups also apply during Rapier's CCD pass.
const SMOOTH_BALL = (1 << 16) | 4;
const DETAILED_BALL = (2 << 16) | 8;
const SMOOTH_SURFACE = (4 << 16) | 1;
const DETAILED_SURFACE = (8 << 16) | 2;

type Surface = {
  collider: RAPIER.Collider | null;
  descriptor: RAPIER.ColliderDesc;
  minimum: Vector3;
  maximum: Vector3;
  boreSensitive: boolean;
  group: number;
};
type SurfaceBody = { body: RAPIER.RigidBody | null; surfaces: Surface[]; radius: number };

function boreRadius(y: number) {
  if (y <= PROFILE[0][0]) return PROFILE[0][1];
  const last = PROFILE.at(-1)!;
  if (y > last[0]) return Math.max(0, last[1] - (y - last[0]));
  const index = PROFILE.findIndex(point => point[0] >= y);
  const low = PROFILE[index - 1], high = PROFILE[index];
  return low[1] + (high[1] - low[1]) * (y - low[0]) / (high[0] - low[0]);
}

/** Broad-phase neighbors can remain present after a native group change. */
export function collisionGroupsAllowContact(a: RAPIER.Collider, b: RAPIER.Collider) {
  const first = a.collisionGroups(), second = b.collisionGroups();
  return ((first >>> 16) & second & 0xffff) !== 0
    && ((second >>> 16) & first & 0xffff) !== 0;
}

/** Cache a collider's bounds in its parent frame, or world space if fixed. */
function surfaceBounds(collider: RAPIER.Collider, boreSensitive: boolean): Surface {
  const shape = collider.shape;
  const vertices: number[] = [];
  if (shape instanceof RAPIER.ConvexPolyhedron) vertices.push(...shape.vertices);
  else {
    const extents = shape instanceof RAPIER.Ball
      ? new Vector3().setScalar(shape.radius)
      : shape instanceof RAPIER.Cuboid ? shape.halfExtents : null;
    if (!extents) throw new Error('Unsupported tama contact surface');
    for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) {
      vertices.push(x * extents.x, y * extents.y, z * extents.z);
    }
  }
  const position = collider.translationWrtParent() ?? collider.translation();
  const rotation = collider.rotationWrtParent() ?? collider.rotation();
  const minimum = new Vector3(Infinity, Infinity, Infinity);
  const maximum = new Vector3(-Infinity, -Infinity, -Infinity);
  const vertex = new Vector3();
  for (let index = 0; index < vertices.length; index += 3) {
    vertex.fromArray(vertices, index).applyQuaternion(rotation).add(position);
    minimum.min(vertex);
    maximum.max(vertex);
  }
  const descriptor = new RAPIER.ColliderDesc(shape)
    .setTranslation(position.x, position.y, position.z).setRotation(rotation)
    .setDensity(0).setFriction(collider.friction()).setRestitution(collider.restitution())
    .setFrictionCombineRule(collider.frictionCombineRule())
    .setRestitutionCombineRule(collider.restitutionCombineRule())
    .setContactSkin(collider.contactSkin()).setCollisionGroups(collider.collisionGroups())
    .setSolverGroups(collider.solverGroups()).setActiveCollisionTypes(collider.activeCollisionTypes())
    .setActiveEvents(collider.activeEvents()).setActiveHooks(collider.activeHooks())
    .setContactForceEventThreshold(collider.contactForceEventThreshold());
  return { collider, descriptor, minimum, maximum, boreSensitive, group: collider.collisionGroups() };
}

/** A smooth spherical exterior with the real cut lip and tapered bore. */
export class TamaContactModel {
  readonly sphere: RAPIER.Collider;
  private readonly bodies: SurfaceBody[] = [];
  private readonly inverse = new Quaternion();
  private readonly position = new Vector3();
  private readonly exteriorPoint = new Vector3();
  private readonly surfacePoint = new Vector3();
  private readonly bodyPoint = new Vector3();
  private readonly bodyInverse = new Quaternion();
  private readonly nearest = new Vector3();
  private readonly detailDescriptors: RAPIER.ColliderDesc[];
  private detailsEnabled = true;

  constructor(private readonly world: RAPIER.World, private readonly ball: MetricBody,
    private readonly liveColliders: RAPIER.Collider[], boreSensitive: readonly RAPIER.Collider[]) {
    const boreHandles = new Set(boreSensitive.map(collider => collider.handle));
    this.sphere = createMetricCollider(world, RAPIER.ColliderDesc.ball(DIM.ballRadius)
      .setDensity(0).setFriction(0.65).setRestitution(0)
      .setCollisionGroups(SMOOTH_BALL), ball);
    this.detailDescriptors = liveColliders.map(piece => {
      piece.setCollisionGroups(DETAILED_BALL);
      const position = piece.translationWrtParent()!;
      return new RAPIER.ColliderDesc(piece.shape)
        .setTranslation(position.x, position.y, position.z)
        .setRotation(piece.rotationWrtParent()!)
        .setDensity(0).setFriction(piece.friction()).setRestitution(piece.restitution())
        .setFrictionCombineRule(piece.frictionCombineRule())
        .setRestitutionCombineRule(piece.restitutionCombineRule())
        .setContactSkin(piece.contactSkin()).setCollisionGroups(DETAILED_BALL)
        .setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS).setContactForceEventThreshold(0);
    });
    const bodies = new Map<number | undefined, SurfaceBody>();
    world.colliders.forEach(collider => {
      const body = collider.parent();
      if (body?.handle === ball.handle) return;
      let entry = bodies.get(body?.handle);
      if (!entry) {
        entry = { body, surfaces: [], radius: 0 };
        bodies.set(body?.handle, entry);
      }
      const surface = surfaceBounds(collider, boreHandles.has(collider.handle));
      entry.surfaces.push(surface);
      entry.radius = Math.max(entry.radius, Math.hypot(
        Math.max(Math.abs(surface.minimum.x), Math.abs(surface.maximum.x)),
        Math.max(Math.abs(surface.minimum.y), Math.abs(surface.maximum.y)),
        Math.max(Math.abs(surface.minimum.z), Math.abs(surface.maximum.z))));
    });
    this.bodies.push(...bodies.values());
    for (const entry of this.bodies) {
      if (!entry.body?.isKinematic()) continue;
      // Freeze the complete ken's mass frame before removing any geometry.
      // Otherwise changing the local center of mass changes the velocity of
      // a rotating contact point even though the commanded grip pose is fixed.
      entry.body.recomputeMassPropertiesFromColliders();
      const mass = entry.body.mass(), center = entry.body.localCom();
      const inertia = entry.body.principalInertia(), frame = entry.body.principalInertiaLocalFrame();
      for (const surface of entry.surfaces) surface.collider!.setDensity(0);
      entry.body.setAdditionalMassProperties(mass, center, inertia, frame, false);
      entry.body.recomputeMassPropertiesFromColliders();
    }
  }

  /** Refresh geometric contact choices before each integration substep. */
  update() {
    this.world.propagateModifiedBodyPositionsToColliders();
    this.inverse.copy(this.ball.rotation()).invert();
    this.position.copy(this.ball.translation());
    const velocity = this.ball.linvel(), spin = this.ball.angvel();
    const ballTravel = (Math.hypot(velocity.x, velocity.y, velocity.z)
      + DIM.ballRadius * Math.hypot(spin.x, spin.y, spin.z)) * this.world.timestep;
    let needsDetails = false;
    for (const entry of this.bodies) {
      this.bodyPoint.copy(this.position).multiplyScalar(SCALE);
      let surfaceTravel = 0;
      if (entry.body) {
        const position = entry.body.translation(), rotation = entry.body.rotation();
        this.bodyInverse.copy(rotation).invert();
        this.bodyPoint.sub(position).applyQuaternion(this.bodyInverse);
        if (entry.body.isKinematic()) {
          const next = entry.body.nextTranslation();
          const nextRotation = entry.body.nextRotation();
          const rotationDot = Math.min(1, Math.abs(rotation.x * nextRotation.x + rotation.y * nextRotation.y
            + rotation.z * nextRotation.z + rotation.w * nextRotation.w));
          surfaceTravel = Math.hypot(next.x - position.x, next.y - position.y, next.z - position.z) / SCALE
            + 2 * Math.acos(rotationDot) * entry.radius / SCALE;
        }
      }
      // Include the next substep's swept motion, so CCD never reaches a nearby
      // opening before its accurate collision representation has been selected.
      const prediction = Math.max(0.003, ballTravel + surfaceTravel + 0.001);
      const reach = (DIM.ballRadius + prediction) * SCALE;
      for (const surface of entry.surfaces) {
        this.nearest.copy(this.bodyPoint).clamp(surface.minimum, surface.maximum);
        const nearby = this.nearest.distanceToSquared(this.bodyPoint) <= reach * reach;
        // Keep a margin beyond the complete next sweep. Shapes are reconstructed
        // from their original geometry before they can participate in contact.
        const activeReach = reach + 0.01 * SCALE;
        const active = this.nearest.distanceToSquared(this.bodyPoint) <= activeReach * activeReach;
        if (entry.body?.isKinematic()) {
          if (!active) {
            if (surface.collider) this.world.removeCollider(surface.collider, false);
            surface.collider = null;
            continue;
          }
          if (!surface.collider) {
            surface.collider = this.world.createCollider(surface.descriptor, entry.body);
            surface.group = surface.descriptor.collisionGroups;
          }
        }
        const collider = surface.collider!;
        const detailed = surface.boreSensitive
          || (nearby && !this.usesSmoothExterior(collider, prediction));
        needsDetails ||= nearby && detailed;
        const group = detailed ? DETAILED_SURFACE : SMOOTH_SURFACE;
        if (surface.group === group) continue;
        collider.setCollisionGroups(group);
        surface.group = group;
      }
    }
    if (needsDetails !== this.detailsEnabled) {
      if (needsDetails) {
        const pieces = this.detailDescriptors.map(descriptor => this.world.createCollider(descriptor, this.ball.raw));
        this.liveColliders.splice(0, this.liveColliders.length, ...pieces, this.sphere);
      } else {
        // Disabled colliders still carry substantial native update overhead in
        // this Rapier build. Remove absent shapes, retaining their exact cached
        // descriptors so the measured bore returns before a possible contact.
        for (const collider of this.liveColliders) {
          if (collider !== this.sphere) this.world.removeCollider(collider, false);
        }
        this.liveColliders.splice(0, this.liveColliders.length, this.sphere);
      }
      this.ball.recomputeMassPropertiesFromColliders();
      this.detailsEnabled = needsDetails;
    }
  }

  private usesSmoothExterior(surface: RAPIER.Collider, prediction: number) {
    // The narrow spike shapes always use the measured bore: when entirely
    // inside it, a full sphere's overlap witness would be ambiguous.
    const contact = this.sphere.contactCollider(surface, prediction * SCALE);
    if (!contact) return true;
    this.exteriorPoint.copy(contact.point1).multiplyScalar(1 / SCALE)
      .sub(this.position).applyQuaternion(this.inverse);
    this.surfacePoint.copy(contact.point2).multiplyScalar(1 / SCALE)
      .sub(this.position).applyQuaternion(this.inverse);
    if (this.exteriorPoint.y <= DIM.ballHoleLipY + LIP_MARGIN) return false;
    const point = this.surfacePoint;
    const insideBore = point.y > -DIM.ballRadius - 0.001 && point.y < DIM.ballRadius
      && Math.hypot(point.x, point.z) < boreRadius(point.y) + LIP_MARGIN;
    return !insideBore;
  }
}
