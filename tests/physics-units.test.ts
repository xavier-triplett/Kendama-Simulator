import assert from 'node:assert/strict';
import test from 'node:test';
import RAPIER from '@dimforge/rapier3d-compat';
import { createMetricBody, createMetricCollider, PHYSICS_UNITS_PER_METER, toPhysicsVector } from '../src/physics-units';
import { TAMA_MASS, KEN_TAMA_RESTITUTION, FLOOR_RESTITUTION } from '../src/materials';

function near(actual: number, expected: number, tolerance: number, context: string) {
  assert.ok(Math.abs(actual - expected) < tolerance, `${context}: expected ${expected}, got ${actual}.`);
}

test('metric bodies preserve density, mass, inertia, impulses, and torque in SI units', async () => {
  await RAPIER.init();
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  world.lengthUnit = PHYSICS_UNITS_PER_METER;
  world.timestep = 1 / 120;
  world.integrationParameters.normalizedAllowedLinearError = 0.0001;
  try {
    const radius = 0.03, density = 650;
    const mass = density * 4 * Math.PI * radius ** 3 / 3;
    const inertia = 0.4 * mass * radius ** 2;
    const body = createMetricBody(world, RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(0.2, 0.5, 0).setCanSleep(false));
    createMetricCollider(world, RAPIER.ColliderDesc.ball(radius).setDensity(density), body);
    body.recomputeMassPropertiesFromColliders();
    near(body.mass(), mass, 1e-7, 'Density-derived mass');
    near(body.principalInertia().z, inertia, 1e-10, 'Rotational inertia');
    body.applyImpulse({ x: 0.02, y: 0, z: 0 }, true);
    near(body.linvel().x, 0.02 / mass, 1e-6, 'Linear impulse response');
    body.addForce({ x: 0.1, y: 0, z: 0 }, true);
    body.addTorque({ x: 0, y: 0, z: 0.001 }, true);
    world.step();
    near(body.linvel().x, (0.02 + 0.1 / 120) / mass, 1e-6, 'Force acceleration');
    near(body.angvel().z, 0.001 / inertia / 120, 1e-5, 'Torque acceleration');
  } finally { world.free(); }
});

test('scaled gravity and collider positions retain a meter-sized fall and floor contact', async () => {
  await RAPIER.init();
  const world = new RAPIER.World(toPhysicsVector({ x: 0, y: -9.81, z: 0 }));
  world.lengthUnit = PHYSICS_UNITS_PER_METER;
  world.timestep = 1 / 120;
  world.integrationParameters.normalizedAllowedLinearError = 0.0001;
  try {
    const body = createMetricBody(world, RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(0, 1, 0).setCanSleep(false).setCcdEnabled(true));
    createMetricCollider(world, RAPIER.ColliderDesc.ball(0.03).setMass(TAMA_MASS).setRestitution(KEN_TAMA_RESTITUTION), body);
    createMetricCollider(world, RAPIER.ColliderDesc.cuboid(2, 0.05, 2)
      .setTranslation(0, -0.05, 0).setRestitution(FLOOR_RESTITUTION));
    for (let tick = 0; tick < 24; tick++) world.step();
    near(body.linvel().y, -9.81 * 0.2, 1e-5, 'Gravitational acceleration');
    near(body.translation().y, 1 - 0.5 * 9.81 * 0.2 ** 2, 0.01, 'Free-fall distance');
    for (let tick = 0; tick < 120; tick++) world.step();
    near(body.translation().y, 0.03, 0.001, 'Sphere resting on the floor');
    near(body.linvel().y, 0, 0.001, 'Resting velocity');
  } finally { world.free(); }
});
