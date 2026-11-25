import { collisionGroupsAllowContact } from '../src/tama-contact';
import assert from 'node:assert/strict';
import test from 'node:test';
import RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';
import { MODEL_DIMENSIONS as DIM } from '../src/assembly';
import tamaProfile from '../src/tama-profile.json';
import { PHYSICS_UNITS_PER_METER } from '../src/physics-units';
import { createPhysics, ROPE_LENGTH, type KendamaPhysics } from '../src/physics';

import cupPath from './cup-catch-path.json';
import { hasKenContact } from './contact-helpers';

const BORE = tamaProfile.bore.map(([y, radius]) => [y / 1000, radius / 1000]);
BORE.push([BORE.at(-1)![0] + BORE.at(-1)![1], 0], [DIM.ballRadius, 0]);
const RIM_POINTS = Array.from({ length: 48 }, (_, index) => {
  const angle = index * Math.PI / 24;
  return new Vector3(DIM.bigCupRim[0],
    DIM.bigCupRim[1] + DIM.bigCupRadius * Math.cos(angle),
    DIM.bigCupRadius * Math.sin(angle));
});

/** Independent geometric check: narrow-phase queries can miss thin overlapping hulls. */
function assertRimOutsideSolidBall(physics: KendamaPhysics, context: string) {
  const inverseBallRotation = new Quaternion().copy(physics.ball.rotation()).invert();
  const ballPosition = physics.ball.translation();
  const kenPosition = physics.ken.translation();
  const kenRotation = physics.ken.rotation();
  for (const rimPoint of RIM_POINTS) {
    const point = rimPoint.clone().applyQuaternion(kenRotation).add(kenPosition)
      .sub(ballPosition).applyQuaternion(inverseBallRotation);
    const outerClearance = DIM.ballRadius - point.length();
    const lipClearance = point.y - BORE[0][0];
    if (outerClearance <= 0 || lipClearance <= 0) continue;
    const radius = Math.hypot(point.x, point.z);
    const interval = BORE.findIndex(([y]) => y >= point.y);
    if (interval <= 0) continue;
    const lower = BORE[interval - 1], upper = BORE[interval];
    const boreRadius = lower[1] + (upper[1] - lower[1])
      * (point.y - lower[0]) / (upper[0] - lower[0]);
    if (radius <= boreRadius) continue; // The measured hole is genuinely empty.
    let boreClearance = Infinity;
    for (let index = 1; index < BORE.length; index++) {
      const a = BORE[index - 1], b = BORE[index];
      const dy = b[0] - a[0], dr = b[1] - a[1];
      const fraction = Math.max(0, Math.min(1,
        ((point.y - a[0]) * dy + (radius - a[1]) * dr) / (dy * dy + dr * dr)));
      boreClearance = Math.min(boreClearance,
        Math.hypot(point.y - a[0] - fraction * dy, radius - a[1] - fraction * dr));
    }
    const penetration = Math.min(outerClearance, lipClearance, boreClearance);
    assert.ok(penetration < 0.0015,
      `${context}: a cup rim point lies ${(penetration * 1000).toFixed(3)} mm inside solid tama wood.`);
  }
}

/** A rim must not cross the solid shell and engage faces inside its convex pieces. */
function assertShallowContact(physics: KendamaPhysics, context: string) {
  assert.equal(physics.world.impulseJoints.len(), 1, 'Only the string joint may connect the bodies.');
  physics.world.impulseJoints.forEach(joint => {
    assert.notEqual(joint.type(), RAPIER.JointType.Fixed, 'Contact must never create an attachment.');
    assert.equal(joint.contactsEnabled(), true);
  });
  assert.equal(physics.ball.isDynamic(), true);
  // A plane-mode ball rolling off a rounded ridge deliberately passes the ken.
  if (physics.rollingOff) return;
  assertRimOutsideSolidBall(physics, context);
  // Manifolds retain pre-solver distances and occasionally obsolete features.
  // Query the shapes at their corrected poses instead of counting those as overlap.
  physics.world.propagateModifiedBodyPositionsToColliders();
  let penetration = 0;
  for (const ballCollider of physics.ballColliders) {
    physics.world.contactPairsWith(ballCollider, kenCollider => {
      if (kenCollider.parent()?.handle !== physics.ken.handle || !collisionGroupsAllowContact(ballCollider, kenCollider)) return;
      const contact = ballCollider.contactCollider(kenCollider, 0);
      if (contact) penetration = Math.max(penetration, -contact.distance / PHYSICS_UNITS_PER_METER);
    });
  }
  assert.ok(penetration < 0.0015,
    `${context}: solid contact penetrated ${(penetration * 1000).toFixed(3)} mm.`);
}

function holdInverted(physics: KendamaPhysics, context: string) {
  let releasedWithinOneSecond = false;
  let stringBecameTaut = false;
  for (let tick = 0; tick < 240; tick++) {
    physics.step();
    assertShallowContact(physics, `${context}, hold ${tick}`);
    const separation = new Vector3().copy(physics.ball.translation()).distanceTo(physics.ken.translation());
    if (tick < 120 && !hasKenContact(physics) && separation > 0.12) releasedWithinOneSecond = true;
    stringBecameTaut ||= physics.stringLength() > ROPE_LENGTH - 0.001;
  }
  assert.ok(releasedWithinOneSecond, `${context}: the unsupported ball must fall away within one second.`);
  assert.ok(stringBecameTaut, `${context}: the falling ball must eventually reach the string's length limit.`);
}

for (const offset of [-0.012, -0.006, 0.012, 0.020]) {
  for (const direction of [-1, 1]) {
    test(`an off-center cup catch releases after inversion (${offset} m, direction ${direction})`, async () => {
      const physics = await createPhysics();
      const context = `Cup offset ${offset}, direction ${direction}`;
      try {
        let cupContact = false;
        // This is ordinary grip input from the stationary reset, including the
        // user's small alignment error. The ball is never placed or steered.
        for (let tick = 0; tick < cupPath.length; tick++) {
          const [x, y, angle] = cupPath[tick];
          const approach = Math.max(0, Math.min(1, (tick - 54) / 24));
          physics.target.set(x + offset * approach, y, 0);
          physics.targetAngle = angle;
          physics.step();
          assertShallowContact(physics, `${context}, catch ${tick}`);
          if (tick > 90) cupContact ||= hasKenContact(physics);
        }
        assert.ok(cupContact, `${context}: the toss must exercise actual solid cup contact.`);
        const initialAngle = physics.targetAngle;
        for (let tick = 1; tick <= 240; tick++) {
          physics.targetAngle = initialAngle + direction * 3.63 * tick / 240;
          physics.step();
          assertShallowContact(physics, `${context}, inversion ${tick}`);
        }
        holdInverted(physics, context);
      } finally { physics.dispose(); }
    });
  }
}
