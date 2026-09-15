import assert from 'node:assert/strict';
import test from 'node:test';
import { Euler, Quaternion, Vector3 } from 'three';
import { BALL_ANCHOR, KEN_ANCHOR, ROPE_LENGTH, STEP, createPhysics } from '../src/physics';

const vector = (value: { x: number; y: number; z: number }) => new Vector3().copy(value);

async function isolatedTether(speed: number) {
  const physics = await createPhysics();
  physics.setSpatialMode(true);
  physics.target.y = 1;
  physics.ken.setTranslation(physics.target, true);
  physics.ken.setNextKinematicTranslation(physics.target);
  physics.world.gravity = { x: 0, y: 0, z: 0 };
  physics.ball.raw.setLinearDamping(0);
  physics.ball.raw.setAngularDamping(0);
  // Isolate the constraint impulse from aerodynamic drag. Rapier's joint
  // impulses are internal and do not use this application-level facade.
  physics.ball.applyImpulse = () => {};
  const rotation = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), -Math.PI / 2);
  const attachment = BALL_ANCHOR.clone().applyQuaternion(rotation);
  physics.ball.setRotation(rotation, true);
  physics.ball.setTranslation(KEN_ANCHOR.clone().add(physics.target)
    .add(new Vector3(0, -ROPE_LENGTH, 0)).sub(attachment), true);
  physics.ball.setLinvel({ x: 0, y: -speed, z: 0 }, true);
  return { physics, attachment };
}

test('very slow vertical input stays quiet and needs only one physics interval', async () => {
  const physics = await createPhysics();
  try {
    physics.setSpatialMode(true);
    const initial = vector(physics.ball.translation());
    for (let tick = 1; tick <= 240; tick++) {
      physics.target.y = 0.45 + 0.002 * tick * STEP;
      physics.step();
      assert.equal(physics.lastSubsteps, 1, 'A 2 mm/s movement must not spend the fast-impact substep budget.');
      const position = physics.ball.translation();
      assert.ok(Math.hypot(position.x - initial.x, position.z - initial.z) < 0.00001,
        'A slow straight lift must not create sideways motion.');
      assert.ok(vector(physics.ball.angvel()).length() < 0.005,
        'A vertically aligned attachment must not develop artificial spin.');
      assert.ok(physics.ropeDistance() <= ROPE_LENGTH + 1e-6);
    }
  } finally { physics.dispose(); }
});

test('an off-center taut string shares its impulse between ball translation and rotation', async () => {
  const speed = 0.2;
  const { physics, attachment } = await isolatedTether(speed);
  try {
    const mass = physics.ball.mass();
    const inertia = physics.ball.principalInertia().z;
    // For an inelastic unilateral constraint, J = closing speed / effective
    // inverse mass. Its lever arm transfers part of the impulse into rotation.
    const impulse = speed / (1 / mass + attachment.x ** 2 / inertia);
    const expectedVelocity = -speed + impulse / mass;
    const expectedSpin = attachment.x * impulse / inertia;
    physics.step();
    assert.ok(Math.abs(physics.ball.linvel().y - expectedVelocity) < 0.001);
    assert.ok(Math.abs(physics.ball.angvel().z - expectedSpin) < 0.02,
      'String tension must rotate the off-center attachment without a separate spin assist.');
    assert.ok(physics.ropeDistance() <= ROPE_LENGTH + 1e-6);
    const finalEnergy = 0.5 * mass * vector(physics.ball.linvel()).lengthSq()
      + 0.5 * inertia * vector(physics.ball.angvel()).lengthSq();
    assert.ok(finalEnergy < 0.5 * mass * speed ** 2,
      'Taking up a slack string cannot add mechanical energy to a stationary grip.');
  } finally { physics.dispose(); }
});

test('fast off-center string motion agrees with a much finer independent integration', async () => {
  const { physics } = await isolatedTether(5);
  const { physics: reference } = await isolatedTether(5);
  try {
    physics.step();
    // Integrate the same physical joint for the same elapsed time at 128 times
    // the normal rate. This bypasses the application adaptive-step selection.
    reference.world.timestep = STEP / 128;
    for (let interval = 0; interval < 128; interval++) reference.world.step();
    assert.ok(physics.lastSubsteps > 1 && physics.lastSubsteps <= 16);
    const referenceVelocity = vector(reference.ball.linvel());
    const referenceSpin = vector(reference.ball.angvel());
    assert.ok(vector(physics.ball.linvel()).distanceTo(referenceVelocity) < referenceVelocity.length() * 0.03,
      'Fast tension must resolve the changing attachment direction, not retain a coarse-step impulse.');
    assert.ok(vector(physics.ball.angvel()).distanceTo(referenceSpin) < referenceSpin.length() * 0.02);
    assert.ok(vector(physics.ball.translation()).distanceTo(reference.ball.translation()) < 0.0001);
    assert.ok(physics.ropeDistance() <= ROPE_LENGTH + 1e-6);
    assert.equal(physics.world.timestep, Math.fround(STEP), 'The public simulation clock must retain its normal tick length.');
  } finally { physics.dispose(); reference.dispose(); }
});

test('substeps distribute the prescribed grip movement and preserve render interpolation', async () => {
  const physics = await createPhysics();
  try {
    physics.setSpatialMode(true);
    const origin = vector(physics.ken.translation());
    const initialRotation = new Quaternion().copy(physics.ken.rotation()).normalize();
    physics.target.add(new Vector3(0.024, 0.01, -0.012));
    physics.targetPitch = 0.12;
    physics.targetYaw = 0.08;
    physics.targetAngle = -0.1;
    const targetRotation = new Quaternion().setFromEuler(new Euler(0.12, 0.08, -0.1, 'YXZ'));
    const observed: { position: Vector3; rotation: Quaternion }[] = [];
    const originalStep = physics.world.step.bind(physics.world);
    physics.world.step = (...args) => {
      originalStep(...args);
      observed.push({ position: vector(physics.ken.translation()),
        rotation: new Quaternion().copy(physics.ken.rotation()).normalize() });
    };
    physics.step();
    assert.ok(observed.length > 1);
    assert.equal(observed.length, physics.lastSubsteps);
    for (let interval = 0; interval < observed.length; interval++) {
      const fraction = (interval + 1) / observed.length;
      assert.ok(observed[interval].position.distanceTo(origin.clone().lerp(physics.target, fraction)) < 1e-6,
        'A substep must receive its share of the hand displacement instead of the entire tick at once.');
      assert.ok(observed[interval].rotation.angleTo(initialRotation.clone().slerp(targetRotation, fraction)) < 0.0001);
    }
    assert.ok(vector(physics.ken.translation()).distanceTo(physics.target) < 1e-6);
    assert.ok(physics.sample(0.5).kenPosition.distanceTo(origin.clone().lerp(physics.target, 0.5)) < 1e-6,
      'Render interpolation must span the complete public tick, not just its final internal interval.');
    assert.ok(physics.ropeDistance() <= ROPE_LENGTH + 1e-6);
    for (const alpha of [0, 0.25, 0.5, 0.75, 1]) {
      const pose = physics.sample(alpha);
      const a = KEN_ANCHOR.clone().applyQuaternion(pose.kenRotation).add(pose.kenPosition);
      const b = BALL_ANCHOR.clone().applyQuaternion(pose.ballRotation).add(pose.ballPosition);
      assert.ok(a.distanceTo(b) <= ROPE_LENGTH + 1e-6);
    }
  } finally { physics.dispose(); }
});
