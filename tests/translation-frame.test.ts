import assert from 'node:assert/strict';
import test from 'node:test';
import RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';
import { TranslationFrame } from '../src/translation-frame';
import { createMetricBody, createMetricCollider, toPhysicsVector } from '../src/physics-units';
import { createPhysics, STEP } from '../src/physics';
import { SPATIAL_SPIKE_DEMO } from '../src/spike-demo';
import { TAMA_MASS, TAMA_LINEAR_DAMPING, TAMA_ANGULAR_DAMPING, KEN_TAMA_RESTITUTION } from '../src/materials';

const dt = 1 / 120;
async function fixture({ support = false, damping = TAMA_LINEAR_DAMPING, height = 0.45 } = {}) {
  await RAPIER.init();
  const world = new RAPIER.World(toPhysicsVector({ x: 0, y: -9.81, z: 0 }));
  world.timestep = dt; world.lengthUnit = 100;
  world.numSolverIterations = 12; world.numInternalPgsIterations = 4; world.maxCcdSubsteps = 4;
  const ken = createMetricBody(world, RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, height, 0));
  const ball = createMetricBody(world, RAPIER.RigidBodyDesc.dynamic()
    .setTranslation(support ? 0 : 0.09, height + 0.045, 0).setCcdEnabled(true).setCanSleep(false)
    .setLinearDamping(damping).setAngularDamping(TAMA_ANGULAR_DAMPING));
  createMetricCollider(world, RAPIER.ColliderDesc.ball(0.03).setMass(TAMA_MASS).setRestitution(KEN_TAMA_RESTITUTION), ball);
  if (support) createMetricCollider(world, RAPIER.ColliderDesc.cuboid(0.05, 0.015, 0.05).setRestitution(KEN_TAMA_RESTITUTION), ken);
  createMetricCollider(world, RAPIER.ColliderDesc.cuboid(5, 0.05, 5).setTranslation(0, -0.37, 0));
  const frame = new TranslationFrame(world, ken, ball, { kenRadius: 0.105, ballRadius: 0.03, floorY: -0.32 });
  return { world, ken, ball, frame };
}

function close(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }, tolerance = 1e-5) {
  assert.ok(new Vector3().copy(a).distanceTo(b) < tolerance, `${JSON.stringify(a)} differs from ${JSON.stringify(b)}`);
}

test('a translated contact frame preserves common motion and the commanded ken target', async () => {
  const still = await fixture({ support: true, damping: 0 });
  const moving = await fixture({ support: true, damping: 0 });
  try {
    for (let tick = 0; tick < 60; tick++) { still.world.step(); moving.world.step(); }
    const boost = new Vector3(0, 3, 0);
    moving.ball.setLinvel(boost, true);
    for (let tick = 0; tick < 24; tick++) {
      const next = new Vector3().copy(moving.ken.translation()).addScaledVector(boost, dt);
      moving.ken.setNextKinematicTranslation(next);
      still.world.step();
      assert.equal(moving.frame.step(), true);
      close(moving.ken.translation(), next);
      close(moving.ken.nextTranslation(), next);
      close(moving.ball.nextTranslation(), moving.ball.translation());
      close(moving.ball.collider(0).translation(), toPhysicsVector(moving.ball.translation()));
      close(moving.ken.collider(0).translation(), toPhysicsVector(moving.ken.translation()));
      close(new Vector3().copy(moving.ball.translation()).sub(moving.ken.translation()),
        new Vector3().copy(still.ball.translation()).sub(still.ken.translation()), 0.00003);
      close(new Vector3().copy(moving.ball.linvel()).sub(boost), still.ball.linvel(), 0.00005);
      assert.equal(moving.ball.raw.isCcdEnabled(), true);
    }
  } finally { still.world.free(); moving.world.free(); }
});

test('world gravity, linear damping and an existing force survive a translation frame', async () => {
  const normal = await fixture({ damping: 0.8 });
  const shifted = await fixture({ damping: 0.8 });
  try {
    const force = new Vector3(0.003, 0.001, -0.002);
    for (const p of [normal, shifted]) {
      p.ball.setLinvel(new Vector3(0.12, 0.25, 0.07), true);
      p.ball.addForce(force, true);
    }
    for (let tick = 0; tick < 12; tick++) {
      const next = new Vector3(0.002 * (tick + 1), 0.45 + 0.001 * (tick + 1), 0.001 * (tick + 1));
      normal.ken.setNextKinematicTranslation(next); shifted.ken.setNextKinematicTranslation(next);
      normal.world.step();
      assert.equal(shifted.frame.step(), true);
      close(shifted.ball.translation(), normal.ball.translation());
      close(shifted.ball.linvel(), normal.ball.linvel());
      close(shifted.ball.raw.userForce(), normal.ball.raw.userForce(), 1e-6);
    }
  } finally { normal.world.free(); shifted.world.free(); }
});

test('entering and leaving the contact frame does not kick a freely moving ball', async () => {
  const normal = await fixture(); const shifted = await fixture();
  let translated = 0;
  try {
    normal.world.gravity = new Vector3(); shifted.world.gravity = new Vector3();
    for (let tick = 0; tick < 120; tick++) {
      const next = new Vector3(-0.25 + 0.24 * Math.sin(tick * Math.PI / 119), 0.45, 0);
      normal.ken.setNextKinematicTranslation(next); shifted.ken.setNextKinematicTranslation(next);
      normal.world.step(); translated += Number(shifted.frame.step());
      close(shifted.ball.translation(), normal.ball.translation());
      close(shifted.ball.linvel(), normal.ball.linvel());
    }
    assert.ok(translated > 10 && translated < 100, `Expected both frames, got ${translated}`);
  } finally { normal.world.free(); shifted.world.free(); }
});

test('reachable floor contact always uses the original world step', async () => {
  const normal = await fixture({ height: -0.27 }); const shifted = await fixture({ height: -0.27 });
  try {
    for (let tick = 0; tick < 30; tick++) {
      const next = new Vector3(0.002 * (tick + 1), -0.27, 0);
      normal.ken.setNextKinematicTranslation(next); shifted.ken.setNextKinematicTranslation(next);
      normal.world.step(); assert.equal(shifted.frame.step(), false);
      assert.deepEqual(shifted.ball.translation(), normal.ball.translation());
      assert.deepEqual(shifted.ball.linvel(), normal.ball.linvel());
    }
  } finally { normal.world.free(); shifted.world.free(); }
});

test('rotation-induced ken center-of-mass velocity survives translation', async () => {
  const normal = await fixture(); const shifted = await fixture();
  try {
    for (const p of [normal, shifted]) {
      createMetricCollider(p.world, RAPIER.ColliderDesc.ball(0.005).setTranslation(0.03, 0, 0).setMass(0.04), p.ken);
      p.ken.recomputeMassPropertiesFromColliders();
      p.ken.setNextKinematicTranslation(new Vector3(0.002, 0.453, 0.001));
      p.ken.setNextKinematicRotation(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), 0.04));
    }
    normal.world.step(); assert.equal(shifted.frame.step(), true);
    close(shifted.ken.linvel(), normal.ken.linvel(), 0.00005);
    close(shifted.ken.angvel(), normal.ken.angvel(), 0.00005);
    assert.deepEqual(shifted.ken.rotation(), normal.ken.rotation());
  } finally { normal.world.free(); shifted.world.free(); }
});

test('a large queued external force disables the frame before the floor can be reached', async () => {
  const normal = await fixture(); const shifted = await fixture();
  try {
    for (const p of [normal, shifted]) {
      p.ball.addForce(new Vector3(0, -2000, 0), true);
      p.ken.setNextKinematicTranslation(new Vector3(0.001, 0.45, 0));
    }
    normal.world.step(); assert.equal(shifted.frame.step(), false);
    assert.deepEqual(shifted.ball.translation(), normal.ball.translation());
    assert.deepEqual(shifted.ball.linvel(), normal.ball.linvel());
  } finally { normal.world.free(); shifted.world.free(); }
});

test('queued external torque uses the original world step', async () => {
  const normal = await fixture(); const shifted = await fixture();
  try {
    for (const p of [normal, shifted]) {
      p.ball.addTorque(new Vector3(0, 0, 0.1), true);
      p.ken.setNextKinematicTranslation(new Vector3(0.001, 0.45, 0));
    }
    normal.world.step(); assert.equal(shifted.frame.step(), false);
    assert.deepEqual(shifted.ball.translation(), normal.ball.translation());
    assert.deepEqual(shifted.ball.angvel(), normal.ball.angvel());
  } finally { normal.world.free(); shifted.world.free(); }
});

test('the measured spiked ball preserves fast shared translation with bounded relative intervals', async () => {
  const still = await createPhysics(); const moving = await createPhysics();
  try {
    for (const p of [still, moving]) {
      p.setSpatialMode(true);
      for (const [x, y, z, angle] of SPATIAL_SPIKE_DEMO) {
        p.target.set(x, y, z); p.targetAngle = angle; p.step();
      }
      assert.equal(p.touchingKen(), true);
    }
    const boost = new Vector3(0, 3, 0);
    moving.ball.setLinvel(new Vector3().copy(moving.ball.linvel()).add(boost), true);
    for (let tick = 0; tick < 24; tick++) {
      moving.target.addScaledVector(boost, STEP);
      still.step(); moving.step();
      assert.ok(moving.lastSubsteps <= 2, `Shared translation required ${moving.lastSubsteps} intervals`);
      close(new Vector3().copy(moving.ball.translation()).sub(moving.ken.translation()),
        new Vector3().copy(still.ball.translation()).sub(still.ken.translation()), 0.0003);
      // World air and linear damping remain active, so allow their small loss
      // over one interval while ruling out the previous CCD velocity clamp.
      close(new Vector3().copy(moving.ball.linvel()).sub(boost), still.ball.linvel(), 0.004);
      assert.equal(moving.ball.raw.isCcdEnabled(), true);
    }
  } finally { still.dispose(); moving.dispose(); }
});
