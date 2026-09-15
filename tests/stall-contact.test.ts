import assert from 'node:assert/strict';
import test from 'node:test';
import RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';
import { MODEL_DIMENSIONS as DIM } from '../src/assembly';
import cupProfiles from '../src/cup-profiles.json';
import tamaProfile from '../src/tama-profile.json';
import { createPhysics, ROPE_LENGTH, type KendamaPhysics } from '../src/physics';
import { stallSupported, type StallKind } from '../src/stall-contact';
import { hasKenContact } from './contact-helpers';

const KINDS: StallKind[] = ['big', 'small', 'handle'];
const Z_AXIS = new Vector3(0, 0, 1);

function setFixture(physics: KendamaPhysics, angle: number, ballPosition: Vector3, ballRotation = new Quaternion()) {
  const rotation = new Quaternion().setFromAxisAngle(Z_AXIS, angle);
  physics.targetAngle = angle;
  physics.ken.setRotation(rotation, true);
  physics.ken.setNextKinematicRotation(rotation);
  physics.ball.setTranslation(ballPosition, true);
  physics.ball.setRotation(ballRotation, true);
  physics.ball.setLinvel(new Vector3(), true);
  physics.ball.setAngvel(new Vector3(), true);
  physics.ball.resetForces(true);
  physics.ball.resetTorques(true);
}

function placeAboveStall(physics: KendamaPhysics, kind: StallKind) {
  const angle = kind === 'big' ? -0.3 : kind === 'small' ? 0.3 : Math.PI / 2;
  const rotation = new Quaternion().setFromAxisAngle(Z_AXIS, angle);
  const position = kind === 'handle' ? new Vector3(0.085, 0.051, 0)
    : new Vector3(kind === 'big' ? -0.036 : 0.036, 0.065, 0).applyQuaternion(rotation);
  setFixture(physics, angle, position.add(physics.ken.translation()));
}

/** Reconstruct the support edge directly from measured model data, independently of stallRim. */
function rimInBall(physics: KendamaPhysics, kind: StallKind) {
  const profile = cupProfiles[kind === 'big' ? 'Big Cup' : kind === 'small' ? 'Small Cup' : 'Bottom Cup'];
  const edgeRadius = profile.outer[profile.outer.length - 1][1] / 1000;
  const local = kind === 'handle' ? new Vector3(edgeRadius, DIM.bottomCupRim[1], 0)
    : new Vector3(kind === 'big' ? DIM.bigCupRim[0] : DIM.smallCupRim[0], DIM.saradoY + edgeRadius, 0);
  return local.applyQuaternion(physics.ken.rotation()).add(physics.ken.translation())
    .sub(physics.ball.translation()).applyQuaternion(new Quaternion().copy(physics.ball.rotation()).invert());
}

function assertPhysicalStall(physics: KendamaPhysics, kind: StallKind) {
  const point = rimInBall(physics, kind);
  assert.ok(point.y >= DIM.ballHoleLipY - 0.001 && point.y < DIM.ballHoleLipY + 0.014,
    `The ${kind} edge must enter the measured opening: ${point.toArray()}.`);
  const bore = tamaProfile.bore.map(([height, radius]) => [height / 1000, radius / 1000]);
  const index = bore.findIndex(([height]) => height >= point.y);
  assert.ok(index >= 0, 'The support point must remain within the measured bore depth.');
  const lower = bore[Math.max(0, index - 1)], upper = bore[index];
  const fraction = upper[0] === lower[0] ? 0 : (point.y - lower[0]) / (upper[0] - lower[0]);
  const radius = lower[1] + (upper[1] - lower[1]) * fraction;
  assert.ok(Math.hypot(point.x, point.z) <= radius + 0.001,
    `The ${kind} edge must enter the hollow bore, rather than the wood: ${point.toArray()}.`);
  assert.ok(hasKenContact(physics), 'Solid contact must support the stall.');
  assert.ok(physics.ropeDistance() < ROPE_LENGTH - 0.05, 'The stall must not rely on string tension.');
  assert.ok(new Vector3().copy(physics.ball.linvel()).length() < 0.03, 'The supported ball must settle.');
  assert.equal(physics.ball.isDynamic(), true);
  assert.equal(physics.world.impulseJoints.len(), 1, 'Only the string may join the bodies.');
  physics.world.impulseJoints.forEach(joint => assert.notEqual(joint.type(), RAPIER.JointType.Fixed));
  assert.equal(stallSupported(physics, kind), true);
  for (const other of KINDS.filter(candidate => candidate !== kind)) {
    assert.equal(stallSupported(physics, other), false, `${kind} support must not be mislabeled as ${other}.`);
  }
}

for (const spatial of [false, true]) {
  for (const kind of KINDS) {
    test(`${kind} stall settles through physical contact and releases when support withdraws in ${spatial ? '3D' : 'plane'} mode`, async () => {
      const physics = await createPhysics();
      try {
        physics.setSpatialMode(spatial);
        // These are isolated collision fixtures, not demonstration paths. After
        // placement only gravity/contact/string forces act on the ball.
        placeAboveStall(physics, kind);
        for (let tick = 0; tick < 300; tick++) physics.step();
        assertPhysicalStall(physics, kind);
        const height = physics.ball.translation().y;
        const gripHeight = physics.target.y;
        let separated = false;
        for (let tick = 1; tick <= 12; tick++) {
          physics.target.y = gripHeight - 0.15 * tick / 12;
          physics.step();
          separated ||= !hasKenContact(physics);
          assert.equal(physics.world.impulseJoints.len(), 1);
          assert.ok(physics.ropeDistance() <= ROPE_LENGTH + 1e-6);
        }
        assert.ok(separated, 'Withdrawing support must separate the objects without a release command.');
        const fall = height - physics.ball.translation().y;
        assert.ok(fall > 0.025 && fall < 0.075,
          `The released ball should fall about 5 cm in 0.1 s, independently of the 15 cm hand movement; fell ${fall} m.`);
        assert.equal(hasKenContact(physics), false, 'The withdrawn rim must be clear of the falling ball.');
        assert.equal(stallSupported(physics, kind), false, 'A released stall must no longer report support.');
      } finally { physics.dispose(); }
    });
  }

  for (const support of ['cup', 'spike'] as const) {
    test(`ordinary ${support} support is not a stall in ${spatial ? '3D' : 'plane'} mode`, async () => {
      const physics = await createPhysics();
      try {
        physics.setSpatialMode(spatial);
        if (support === 'cup') {
          const angle = -Math.PI / 2;
          const ballPosition = new Vector3(-0.07, DIM.saradoY, 0)
            .applyQuaternion(new Quaternion().setFromAxisAngle(Z_AXIS, angle)).add(physics.ken.translation());
          setFixture(physics, angle, ballPosition, new Quaternion().setFromAxisAngle(Z_AXIS, Math.PI));
        } else {
          setFixture(physics, 0, new Vector3(0, DIM.spikeTipY + 0.045, 0).add(physics.ken.translation()));
        }
        for (let tick = 0; tick < 300; tick++) physics.step();
        assert.ok(hasKenContact(physics), `The negative fixture must exercise real ${support} support.`);
        assert.ok(new Vector3().copy(physics.ball.linvel()).length() < 0.03);
        assert.ok(physics.ropeDistance() < ROPE_LENGTH - 0.05);
        for (const kind of KINDS) assert.equal(stallSupported(physics, kind), false);
      } finally { physics.dispose(); }
    });
  }
}
