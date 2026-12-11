import { Quaternion, Vector3 } from 'three';
import { collisionGroupsAllowContact } from '../src/tama-contact';
import { PHYSICS_UNITS_PER_METER } from '../src/physics-units';
import type { KendamaPhysics } from '../src/physics';

/** Check every solid piece: a concave tama uses multiple convex colliders. */
export function hasKenContact(physics: KendamaPhysics, maximumDistance = 0.0008): boolean {
  let contact = false;
  for (let ballIndex = 0; ballIndex < physics.ball.numColliders(); ballIndex++) {
    const ballCollider = physics.ball.collider(ballIndex);
    // Query actual broad-phase neighbors instead of scanning every ken piece.
    physics.world.contactPairsWith(ballCollider, kenCollider => {
      if (kenCollider.parent()?.handle !== physics.ken.handle || !collisionGroupsAllowContact(ballCollider, kenCollider)) return;
      physics.world.contactPair(ballCollider, kenCollider, manifold => {
        for (let point = 0; point < manifold.numContacts(); point++) {
          if (manifold.contactDist(point) / PHYSICS_UNITS_PER_METER <= maximumDistance) contact = true;
        }
      });
    });
    if (contact) return true;
  }
  return false;
}

/** Use the stopper-shifted center and the principal frame for energy tests. */
export function mechanicalEnergy({ ball }: KendamaPhysics) {
  const axes = new Quaternion().copy(ball.rotation()).multiply(new Quaternion().copy(ball.raw.principalInertiaLocalFrame()));
  const spin = new Vector3().copy(ball.angvel()).applyQuaternion(axes.invert());
  const inertia = ball.principalInertia();
  return ball.mass() * 9.81 * ball.raw.worldCom().y / PHYSICS_UNITS_PER_METER
    + 0.5 * ball.mass() * new Vector3().copy(ball.linvel()).lengthSq()
    + 0.5 * (inertia.x * spin.x ** 2 + inertia.y * spin.y ** 2 + inertia.z * spin.z ** 2);
}
