import assert from 'node:assert/strict';
import test from 'node:test';
import RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';
import { MODEL_DIMENSIONS as DIM } from '../src/assembly';
import { createMetricBody, createMetricCollider, PHYSICS_UNITS_PER_METER as SCALE, toPhysicsVector } from '../src/physics-units';
import { createTamaColliders } from '../src/tama-collider';
import { TamaContactModel } from '../src/tama-contact';
import { TAMA_MASS, TAMA_LINEAR_DAMPING, TAMA_ANGULAR_DAMPING, KEN_TAMA_RESTITUTION, FLOOR_RESTITUTION } from '../src/materials';

const DT = 1 / 120;
async function floorFixture(rotation = new Quaternion()) {
  await RAPIER.init();
  const world = new RAPIER.World(toPhysicsVector({ x: 0, y: -9.81, z: 0 }));
  world.lengthUnit = SCALE;
  world.timestep = DT;
  world.numSolverIterations = 12;
  world.numInternalPgsIterations = 4;
  world.maxCcdSubsteps = 4;
  world.integrationParameters.normalizedAllowedLinearError = 0.0001;
  world.integrationParameters.normalizedPredictionDistance = 0.0002;
  const ball = createMetricBody(world, RAPIER.RigidBodyDesc.dynamic()
    .setCcdEnabled(true).setCanSleep(false).setLinearDamping(TAMA_LINEAR_DAMPING).setAngularDamping(TAMA_ANGULAR_DAMPING)
    .setAdditionalMassProperties(TAMA_MASS, new Vector3(),
      new Vector3().setScalar(0.4 * TAMA_MASS * DIM.ballRadius ** 2), new Quaternion()));
  const pieces = createTamaColliders(world, ball);
  createMetricCollider(world, RAPIER.ColliderDesc.cuboid(2, 0.05, 2)
    .setTranslation(0, -0.05, 0).setFriction(0.7).setRestitution(FLOOR_RESTITUTION));
  const contacts = new TamaContactModel(world, ball, pieces, []);
  ball.recomputeMassPropertiesFromColliders();
  ball.setRotation(rotation, true);
  return { world, ball, step() { contacts.update(); world.step(); } };
}

test('a vertical impact on the round shell does not invent sideways motion or spin', async () => {
  for (let orientation = 0; orientation < 12; orientation++) {
    // The drilled opening points sideways or upward, clear of the contact.
    const rotation = new Quaternion().setFromAxisAngle(
      new Vector3(Math.cos(orientation * 0.87), 0, Math.sin(orientation * 0.87)),
      Math.PI / 2 + orientation * 0.027);
    const fixture = await floorFixture(rotation);
    try {
      fixture.ball.setTranslation({ x: 0, y: DIM.ballRadius + 0.08, z: 0 }, true);
      let bounced = false;
      for (let tick = 0; tick < 80; tick++) {
        const incoming = fixture.ball.linvel().y;
        fixture.step();
        const velocity = fixture.ball.linvel();
        if (incoming >= -0.5 || velocity.y <= 0) continue;
        bounced = true;
        assert.ok(Math.hypot(velocity.x, velocity.z) < 0.001,
          `Orientation ${orientation} created a sideways kick.`);
        assert.ok(new Vector3().copy(fixture.ball.angvel()).length() < 0.04,
          `Orientation ${orientation} created spin in a centered impact.`);
        assert.ok(Math.abs(velocity.y / -incoming - (KEN_TAMA_RESTITUTION + FLOOR_RESTITUTION) / 2) < 0.01,
          'The normal bounce must match the combined material restitution.');
        break;
      }
      assert.ok(bounced, 'The solid spherical side must collide with the floor.');
    } finally { fixture.world.free(); }
  }
});

test('a slowly rolling round shell stays smooth in every horizontal direction', async () => {
  for (let direction = 0; direction < 8; direction++) {
    const angle = direction * Math.PI / 4;
    const fixture = await floorFixture(new Quaternion().setFromAxisAngle(
      new Vector3(Math.cos(angle), 0, Math.sin(angle)), Math.PI / 2));
    try {
      const speed = 0.12;
      fixture.ball.setTranslation({ x: 0, y: DIM.ballRadius + 0.0001, z: 0 }, true);
      fixture.ball.setLinvel({ x: Math.cos(angle) * speed, y: 0, z: Math.sin(angle) * speed }, true);
      fixture.ball.setAngvel({ x: Math.sin(angle) * speed / DIM.ballRadius, y: 0,
        z: -Math.cos(angle) * speed / DIM.ballRadius }, true);
      // The bore axis coincides with the rolling axis and remains above the floor.
      for (let tick = 0; tick < 120; tick++) {
        fixture.step();
        const velocity = fixture.ball.linvel();
        assert.ok(Math.abs(velocity.x * Math.sin(angle) - velocity.z * Math.cos(angle)) < 0.001,
          'Static friction must not make a round ball zigzag across a level floor.');
        assert.ok(Math.abs(velocity.y) < 0.001, 'A smooth rolling contact must not hop.');
      }
      const velocity = fixture.ball.linvel();
      assert.ok(Math.hypot(velocity.x, velocity.z) > 0.10,
        'Mesh facets must not act as hidden rolling brakes.');
      assert.ok(Math.hypot(velocity.x, velocity.z) <= speed + 0.0001);
      assert.ok(Math.hypot(fixture.ball.translation().x, fixture.ball.translation().z) > 0.10);
    } finally { fixture.world.free(); }
  }
});

test('the lower opening rests on its actual cut lip instead of an invisible spherical cap', async () => {
  const fixture = await floorFixture();
  try {
    fixture.ball.setTranslation({ x: 0, y: DIM.ballRadius + 0.01, z: 0 }, true);
    for (let tick = 0; tick < 480; tick++) fixture.step();
    assert.ok(Math.abs(fixture.ball.translation().y + DIM.ballHoleLipY) < 0.0005,
      `The missing cap supported the ball at ${fixture.ball.translation().y} m.`);
    assert.ok(new Vector3().copy(fixture.ball.linvel()).length() < 0.005);
  } finally { fixture.world.free(); }
});

test('rolling across the hole lip cannot launch the ball or add mechanical energy', async () => {
  for (const direction of [-1, 1]) {
    const fixture = await floorFixture(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), direction));
    try {
      fixture.ball.setTranslation({ x: 0, y: DIM.ballRadius + 0.0001, z: 0 }, true);
      fixture.ball.setLinvel({ x: direction * 0.35, y: 0, z: 0 }, true);
      fixture.ball.setAngvel({ x: 0, y: 0, z: -direction * 0.35 / DIM.ballRadius }, true);
      const energy = () => {
        const velocity = fixture.ball.linvel(), spin = fixture.ball.angvel();
        return TAMA_MASS * 9.81 * fixture.ball.translation().y
          + 0.5 * TAMA_MASS * new Vector3().copy(velocity).lengthSq()
          + 0.5 * fixture.ball.principalInertia().x * new Vector3().copy(spin).lengthSq();
      };
      const initial = energy();
      for (let tick = 0; tick < 360; tick++) {
        fixture.step();
        assert.ok(energy() < initial + 0.0001,
          `A fixed floor added energy while the bore crossed the contact at tick ${tick}.`);
        assert.ok(fixture.ball.translation().y > -DIM.ballHoleLipY - 0.001);
      }
    } finally { fixture.world.free(); }
  }
});



test('an oblique impact transfers tangential momentum into rolling through contact friction', async () => {
  const fixture = await floorFixture(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 2));
  try {
    fixture.ball.setTranslation({ x: 0, y: DIM.ballRadius + 0.0001, z: 0 }, true);
    fixture.ball.setLinvel({ x: 1, y: -1, z: 0 }, true);
    let impact = false;
    for (let tick = 0; tick < 10; tick++) {
      const previousY = fixture.ball.linvel().y;
      fixture.step();
      const velocity = fixture.ball.linvel(), spin = fixture.ball.angvel();
      if (previousY >= -0.5 || velocity.y <= 0) continue;
      impact = true;
      // For I = 2/5 m r², sufficient static friction turns an initially sliding
      // sphere into a rolling sphere at 5/7 of its incoming tangential speed.
      assert.ok(Math.abs(velocity.x - 5 / 7) < 0.015);
      assert.ok(Math.abs(velocity.x + DIM.ballRadius * spin.z) < 0.015);
      assert.ok(Math.abs(velocity.z) < 0.001);
      break;
    }
    assert.ok(impact, 'The grazing trajectory must exercise a physical impact.');
  } finally { fixture.world.free(); }
});
