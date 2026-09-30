import assert from 'node:assert/strict';
import test from 'node:test';
import RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';
import { TranslationFrame } from '../src/translation-frame';
import { createMetricBody, createMetricCollider, toPhysicsVector } from '../src/physics-units';
import { TAMA_MASS, TAMA_LINEAR_DAMPING, TAMA_ANGULAR_DAMPING, KEN_TAMA_RESTITUTION } from '../src/materials';

test('repeated translated plane contacts preserve locked axes and the prescribed kinematic body', async () => {
  await RAPIER.init();
  const world = new RAPIER.World(toPhysicsVector({ x: 0, y: -9.81, z: 0 }));
  try {
    const dt = 1 / 120;
    world.timestep = dt;
    world.lengthUnit = 100;
    world.numSolverIterations = 12;
    world.numInternalPgsIterations = 4;
    world.maxCcdSubsteps = 4;
    const ken = createMetricBody(world, RAPIER.RigidBodyDesc.kinematicPositionBased()
      .setTranslation(0, 0.45, 0).setCanSleep(false)
      .enabledTranslations(true, true, false).enabledRotations(false, false, true));
    const ball = createMetricBody(world, RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(0.015, 0.495, 0).setCcdEnabled(true).setCanSleep(false)
      .setLinearDamping(TAMA_LINEAR_DAMPING).setAngularDamping(TAMA_ANGULAR_DAMPING)
      .enabledTranslations(true, true, false).enabledRotations(false, false, true));
    const ballCollider = createMetricCollider(world,
      RAPIER.ColliderDesc.ball(0.03).setMass(TAMA_MASS).setRestitution(KEN_TAMA_RESTITUTION), ball);
    // The support and its center of mass are displaced from the grip origin.
    const support = createMetricCollider(world, RAPIER.ColliderDesc.cuboid(0.05, 0.015, 0.025)
      .setTranslation(0.025, 0, 0).setMass(0.05).setRestitution(KEN_TAMA_RESTITUTION), ken);
    ken.recomputeMassPropertiesFromColliders();
    const frame = new TranslationFrame(world, ken, ball,
      { kenRadius: 0.105, ballRadius: 0.03, floorY: -0.32 });
    for (let tick = 0; tick < 60; tick++) world.step();
    const center = new Vector3().copy(ken.raw.localCom());
    assert.ok(center.x > 2, 'The fixture must exercise an off-center mass frame.');
    ball.setLinvel(new Vector3(0, 0.096, 0), true);
    let contactTicks = 0;
    let maximumRollSpeed = 0;
    for (let tick = 1; tick <= 120; tick++) {
      const next = new Vector3(0.004 * Math.sin(tick * 0.07), 0.45 + tick * 0.0008, 0);
      const rotation = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), 0.015 * Math.sin(tick * 0.05));
      ken.setNextKinematicTranslation(next);
      ken.setNextKinematicRotation(rotation);
      if (tick % 12 === 0) {
        // Off-plane impulses must remain blocked after repeated body-type cycles.
        ball.applyImpulse(new Vector3(0, 0, 0.001), true);
        ball.raw.applyTorqueImpulse({ x: 0.005, y: -0.007, z: 0 }, true);
      }
      assert.equal(frame.step(), true, 'Every tick must exercise a nonzero translation frame.');
      assert.equal(ken.raw.bodyType(), RAPIER.RigidBodyType.KinematicPositionBased);
      assert.equal(ball.raw.bodyType(), RAPIER.RigidBodyType.Dynamic);
      assert.equal(ball.raw.isCcdEnabled(), true);
      assert.ok(new Vector3().copy(ken.translation()).distanceTo(next) < 1e-7);
      assert.ok(new Vector3().copy(ken.nextTranslation()).distanceTo(next) < 1e-7);
      assert.ok(new Vector3().copy(ken.raw.localCom()).distanceTo(center) < 1e-7);
      for (const body of [ken, ball]) {
        assert.ok(Math.abs(body.translation().z) < 1e-8);
        assert.ok(Math.abs(body.linvel().z) < 1e-8);
        assert.ok(Math.hypot(body.angvel().x, body.angvel().y) < 1e-8);
        assert.ok(Math.hypot(body.rotation().x, body.rotation().y) < 1e-8);
      }
      assert.equal(ball.raw.effectiveInvMass().z, 0);
      const inverseInertia = ball.raw.effectiveWorldInvInertia();
      assert.equal(inverseInertia.m11, 0);
      assert.equal(inverseInertia.m22, 0);
      assert.ok(inverseInertia.m33 > 0, 'Rotation in the practice plane must remain free.');
      maximumRollSpeed = Math.max(maximumRollSpeed, Math.abs(ken.angvel().z));
      world.contactPair(ballCollider, support, manifold => {
        if (manifold.numSolverContacts() > 0) contactTicks++;
      });
    }
    assert.ok(contactTicks >= 110, `Expected continuous support, got ${contactTicks} contact ticks.`);
    assert.ok(maximumRollSpeed > 0.05, 'The prescribed in-plane rotation must survive the body-type cycle.');
    assert.ok(ball.translation().y > 0.58, 'The dynamic ball must follow the moving support.');
  } finally { world.free(); }
});
