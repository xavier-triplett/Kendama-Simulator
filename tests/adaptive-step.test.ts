import assert from 'node:assert/strict';
import test from 'node:test';
import { Euler, Quaternion, Vector3 } from 'three';
import { fromPhysicsVector } from '../src/physics-units';
import { BALL_ANCHOR, KEN_ANCHOR, ROPE_LENGTH, STEP, createPhysics } from '../src/physics';

const vector = (value: { x: number; y: number; z: number }) => new Vector3().copy(value);

async function isolatedTether(speed: number) {
  const physics = await createPhysics();
  physics.setSpatialMode(true);
  // Base cup up: the string runs clear of the wood, straight from its hole.
  physics.reset(Math.PI);
  physics.target.y = 1;
  physics.ken.setTranslation(physics.target, true);
  physics.ken.setNextKinematicTranslation(physics.target);
  physics.world.gravity = { x: 0, y: 0, z: 0 };
  physics.ball.raw.setLinearDamping(0);
  physics.ball.raw.setAngularDamping(0);
  // Isolate the constraint impulse from aerodynamic drag and knot friction.
  // Rapier's joint impulses are internal and do not use this application-level facade.
  physics.ball.applyImpulse = () => {};
  physics.ball.setAngvel = () => {};
  const rotation = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), -Math.PI / 2);
  const attachment = BALL_ANCHOR.clone().applyQuaternion(rotation);
  physics.ball.setRotation(rotation, true);
  physics.ball.setTranslation(KEN_ANCHOR.clone().applyQuaternion(physics.ken.rotation()).add(physics.target)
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

test('a freely spinning ball with a slack string does not request contact substeps in empty space', async () => {
  const physics = await createPhysics();
  try {
    physics.setSpatialMode(true);
    physics.ball.setTranslation({ x: 0.22, y: 0.5, z: 0 }, true);
    physics.ball.setLinvel({ x: 0.4, y: 0.3, z: 0.2 }, true);
    physics.ball.setAngvel({ x: 150, y: 200, z: 80 }, true);
    for (let tick = 0; tick < 12; tick++) {
      physics.step();
      assert.equal(physics.lastSubsteps, 1,
        'Ball surface spin must not spend a collision budget while nothing can reach it.');
      assert.ok(physics.ropeDistance() < ROPE_LENGTH - 0.08);
      assert.ok(!physics.lastStepHadKenContact);
    }
    assert.ok(physics.ball.translation().x > 0.25, 'Free translation must continue normally.');
    assert.ok(vector(physics.ball.angvel()).length() > 250, 'The optimization must not damp or freeze the spin.');
  } finally { physics.dispose(); }
});

test('spin around the string attachment axis does not cause repeated rope refinement', async () => {
  const physics = await createPhysics();
  try {
    physics.setSpatialMode(true);
    const position = vector(physics.ball.translation());
    const axis = BALL_ANCHOR.clone().applyQuaternion(physics.ball.rotation()).normalize();
    physics.ball.setAngvel(axis.multiplyScalar(200), true);
    for (let tick = 0; tick < 120; tick++) {
      physics.step();
      assert.equal(physics.lastSubsteps, 1, 'Rotation that leaves the attachment fixed does not stretch the string.');
      assert.ok(vector(physics.ball.translation()).distanceTo(position) < 0.00001);
      assert.ok(physics.ropeDistance() <= ROPE_LENGTH + 1e-6);
    }
    assert.ok(vector(physics.ball.angvel()).length() > 170, 'The freely spinning ball must remain dynamic.');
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
    // At a right-angle attachment the cord just begins to wrap the ball, which
    // moves its lever arm by a few hundredths of a percent.
    assert.ok(physics.ball.angvel().z > expectedSpin * 0.99
      && physics.ball.angvel().z <= expectedSpin * 1.001,
      'String tension must transfer the predicted angular impulse before cord damping.');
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

test('a turning hole takes up slack along the ball surface before the end of the tick', async () => {
  const physics = await createPhysics(1);
  try {
    physics.setSpatialMode(true);
    physics.reset(Math.PI);
    physics.world.gravity = { x: 0, y: 0, z: 0 };
    const center = physics.stringLeavesKen().add(new Vector3(0, -0.355, 0));
    physics.ball.setTranslation(center, true);
    physics.ball.setRotation(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 2 + 0.004), true);
    physics.ball.setAngvel(new Vector3(0, 0, 180), true);
    const localCom = vector(fromPhysicsVector(physics.ball.raw.localCom()));
    const initialCom = localCom.clone().applyQuaternion(physics.ball.rotation()).add(center);
    physics.step();

    // During the first half the tangent is stationary and there is still
    // about 22 mm of slack. Only the last fraction of the turn pulls.
    assert.equal(physics.sample(0.5).stringLoaded, false);
    // The tied knot offsets the geometric center. Free spin preserves
    // the center of mass while the geometric center revolves around it.
    const middle = physics.sample(0.5);
    const middleCom = localCom.applyQuaternion(middle.ballRotation).add(middle.ballPosition);
    assert.ok(middleCom.distanceTo(initialCom) < 1e-6);
    assert.ok(middle.ballPosition.distanceTo(center) > 1e-6);
    assert.equal(physics.sample(1).stringLoaded, true);
    assert.ok(Math.abs(physics.stringLength() - ROPE_LENGTH) < 1e-5);
    assert.ok(physics.ball.linvel().y > 1 && physics.ball.angvel().z < 100);
    physics.step();
    assert.equal(physics.sample(1).stringLoaded, false, 'The string releases as the ball unwinds.');
  } finally { physics.dispose(); }
});

test('render samples follow the direction of a fast free spin past half a turn', async () => {
  const physics = await createPhysics(1);
  try {
    physics.setSpatialMode(true);
    physics.ball.setTranslation(new Vector3(0.2, 1, 0), true);
    physics.ball.setRotation(new Quaternion(), true);
    physics.ball.setAngvel(new Vector3(0, 0, 420), true);
    physics.step();
    const middle = new Vector3(1, 0, 0).applyQuaternion(physics.sample(0.5).ballRotation);
    assert.ok(middle.y > 0.95, 'A shortest-path interpolation would reverse the spin.');
    assert.equal(physics.sample(0.5).stringLoaded, false);
  } finally { physics.dispose(); }
});
