import assert from 'node:assert/strict';
import test from 'node:test';
import { Euler, Quaternion, Vector3 } from 'three';
import { MODEL_DIMENSIONS as DIM } from '../src/assembly';
import { BALL_ANCHOR, CUP_RIM, KEN_ANCHOR, ROPE_LENGTH, STEP, createPhysics, type KendamaPhysics } from '../src/physics';
import { hasKenContact } from './contact-helpers';

function assertString(physics: KendamaPhysics) {
  assert.ok(physics.ropeDistance() <= ROPE_LENGTH + 1e-6, 'The physical string must retain its maximum length in 3D.');
  for (const alpha of [0.25, 0.5, 0.75]) {
    const pose = physics.sample(alpha);
    const a = KEN_ANCHOR.clone().applyQuaternion(pose.kenRotation).add(pose.kenPosition);
    const b = BALL_ANCHOR.clone().applyQuaternion(pose.ballRotation).add(pose.ballPosition);
    assert.ok(a.distanceTo(b) <= ROPE_LENGTH + 1e-6, 'Render interpolation must preserve the 3D string limit.');
  }
  assert.equal(physics.world.impulseJoints.len(), 1);
  assert.equal(physics.ball.isDynamic(), true);
}

test('a ball reset hangs motionless below a translated and rotated 3D grip', async () => {
  const physics = await createPhysics();
  try {
    physics.setSpatialMode(true);
    physics.target.set(0.13, 0.55, -0.19);
    physics.targetPitch = 0.5;
    physics.targetYaw = 0.9;
    physics.targetAngle = -0.4;
    physics.step();
    const ken = new Vector3().copy(physics.ken.translation());
    const rotation = new Quaternion().copy(physics.ken.rotation());
    physics.resetBall();
    const ball = new Vector3().copy(physics.ball.translation());
    const a = physics.stringLeavesKen();
    const b = BALL_ANCHOR.clone().applyQuaternion(physics.ball.rotation()).add(ball);
    assert.ok(Math.hypot(b.x - a.x, b.z - a.z) < 1e-6 && b.y < a.y, 'The ball must hang straight below where its string leaves the ken.');
    assert.ok(Math.abs(physics.stringLength() - ROPE_LENGTH) < 1e-6);
    assert.equal(new Vector3().copy(physics.ball.linvel()).length(), 0);
    assert.equal(new Vector3().copy(physics.ball.angvel()).length(), 0);
    for (let tick = 0; tick < 240; tick++) {
      physics.step();
      assert.ok(new Vector3().copy(physics.ken.translation()).distanceTo(ken) < 1e-7);
      assert.ok(new Vector3().copy(physics.ball.translation()).distanceTo(ball) < 0.00001,
        'Reset must not introduce a sideways swing or depth drift.');
      assertString(physics);
    }
  } finally { physics.dispose(); }
});

test('full 3D mode permits ball depth travel and rotation around all axes', async () => {
  const physics = await createPhysics();
  try {
    physics.setSpatialMode(true);
    physics.ball.setTranslation({ x: 0.12, y: 0.3, z: 0.08 }, true);
    physics.ball.setLinvel({ x: 0.1, y: 0, z: 0.3 }, true);
    physics.ball.setAngvel({ x: 1, y: 2, z: 3 }, true);
    for (let tick = 0; tick < 12; tick++) physics.step();
    assert.ok(physics.ball.translation().z > 0.10, 'Depth velocity must not be constrained to the screen plane.');
    const rotation = physics.ball.rotation();
    assert.ok(Math.abs(rotation.x) > 0.02 && Math.abs(rotation.y) > 0.05 && Math.abs(rotation.z) > 0.10,
      'The ball must be free to tumble in every axis.');
    assertString(physics);
  } finally { physics.dispose(); }
});

test('3D motion preserves the prescribed grip pose and bounded physical and rendered rope', async () => {
  const physics = await createPhysics();
  try {
    physics.setSpatialMode(true);
    let depthRange = 0;
    for (let tick = 0; tick < 480; tick++) {
      const time = tick * STEP;
      physics.target.set(0.18 * Math.sin(time * 3), 0.45 + 0.13 * Math.sin(time * 2), 0.16 * Math.sin(time * 2.4));
      physics.targetPitch = 0.7 * Math.sin(time * 1.7);
      physics.targetYaw = time * 1.2;
      physics.targetAngle = 0.9 * Math.sin(time * 2.1);
      physics.step();
      assert.ok(new Vector3().copy(physics.ken.translation()).distanceTo(physics.target) < 1e-6,
        'String tension and collisions must not displace the held ken.');
      const expected = new Quaternion().setFromEuler(new Euler(physics.targetPitch, physics.targetYaw, physics.targetAngle, 'YXZ'));
      assert.ok(Math.abs(expected.dot(new Quaternion().copy(physics.ken.rotation()))) > 1 - 1e-6,
        'The held grip must retain its commanded orientation.');
      depthRange = Math.max(depthRange, Math.abs(physics.ball.translation().z));
      for (const value of Object.values(physics.ball.translation())) assert.ok(Number.isFinite(value));
      assertString(physics);
    }
    assert.ok(depthRange > 0.05, 'The exercise must actually leave the XY plane.');
  } finally { physics.dispose(); }
});

for (const support of ['cup', 'spike'] as const) {
  test(`a 3D ${support} supports a falling ball and releases it when withdrawn`, async () => {
    const physics = await createPhysics();
    try {
      physics.setSpatialMode(true);
      physics.target.set(0.08, 0.45, -0.12);
      physics.targetYaw = 0.7;
      physics.targetAngle = support === 'cup' ? -Math.PI / 2 : 0;
      physics.step();
      const rotation = new Quaternion().copy(physics.ken.rotation());
      const center = support === 'cup'
        ? CUP_RIM.clone().applyQuaternion(rotation).add(physics.ken.translation())
        : new Vector3(0, DIM.spikeTipY, 0).applyQuaternion(rotation).add(physics.ken.translation());
      physics.ball.setTranslation(center.add(new Vector3(0, DIM.ballRadius + 0.03, 0)), true);
      physics.ball.setRotation(support === 'cup'
        ? new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI)
        : new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), physics.targetYaw), true);
      physics.ball.setLinvel(new Vector3(), true);
      physics.ball.setAngvel(new Vector3(), true);
      let supportedTicks = 0;
      for (let tick = 0; tick < 360; tick++) {
        physics.step();
        supportedTicks = hasKenContact(physics) ? supportedTicks + 1 : 0;
        assertString(physics);
      }
      assert.ok(supportedTicks >= 60, 'The geometry must support the ball through physical contacts.');
      const height = physics.ball.translation().y;
      const origin = physics.target.y;
      let separated = false;
      for (let tick = 1; tick <= 36; tick++) {
        physics.target.y = origin - 0.15 * Math.min(tick / 12, 1);
        physics.step();
        separated ||= !hasKenContact(physics);
        assertString(physics);
      }
      assert.ok(separated, 'Withdrawing support must separate the freely simulated objects.');
      assert.ok(physics.ball.translation().y < height - 0.05, 'Gravity must act on the unsupported ball.');
    } finally { physics.dispose(); }
  });
}

test('switching between spatial play and planar practice resets motion and restores each constraint set', async () => {
  const physics = await createPhysics();
  try {
    for (let repetition = 0; repetition < 2; repetition++) {
      physics.setSpatialMode(true);
      physics.target.set(0.1, 0.6, 0.2);
      physics.targetPitch = 0.5;
      physics.targetYaw = 0.7;
      for (let tick = 0; tick < 12; tick++) physics.step();
      physics.setSpatialMode(false);
      assert.equal(physics.spatial, false);
      assert.equal(physics.targetPitch, 0);
      assert.equal(physics.targetYaw, 0);
      assert.equal(physics.ball.translation().z, 0);
      assert.equal(physics.ken.translation().z, 0);
      assert.equal(new Vector3().copy(physics.ball.linvel()).length(), 0);
      physics.ball.applyImpulse({ x: 0, y: 0, z: 0.065 }, true);
      physics.ball.addTorque({ x: 0.01, y: 0.01, z: 0 }, true);
      for (let tick = 0; tick < 12; tick++) physics.step();
      assert.equal(physics.ball.translation().z, 0);
      assert.equal(physics.ball.rotation().x, 0);
      assert.equal(physics.ball.rotation().y, 0);
    }
  } finally { physics.dispose(); }
});


test('a depth-direction impact cannot displace the held grip or amplify its prescribed speed', async () => {
  const physics = await createPhysics();
  try {
    physics.setSpatialMode(true);
    physics.ball.setTranslation({ x: 0, y: 0.46, z: 0.1 }, true);
    physics.ball.setLinvel(new Vector3(), true);
    physics.ball.setAngvel(new Vector3(), true);
    let contact = false;
    let maximumEnergy = 0;
    // A smooth 35 cm reach over a quarter second, including zero speed at both ends.
    const duration = 0.25;
    const maximumGripSpeed = 0.35 * Math.PI / (2 * duration);
    for (let tick = 1; tick <= 60; tick++) {
      const fraction = Math.min(tick * STEP / duration, 1);
      physics.target.z = 0.35 * (1 - Math.cos(Math.PI * fraction)) / 2;
      physics.step();
      assert.ok(new Vector3().copy(physics.ken.translation()).distanceTo(physics.target) < 1e-6,
        'A depth impact must not clamp the prescribed hand position.');
      contact ||= physics.lastStepHadKenContact || hasKenContact(physics);
      const velocity = new Vector3().copy(physics.ball.linvel());
      const spin = new Vector3().copy(physics.ball.angvel());
      maximumEnergy = Math.max(maximumEnergy,
        0.5 * physics.ball.mass() * velocity.lengthSq()
        + 0.5 * physics.ball.principalInertia().z * spin.lengthSq());
      assertString(physics);
    }
    assert.ok(contact, 'The depth movement must exercise a physical impact.');
    const speedBudget = 2 * maximumGripSpeed + 9.81 * 60 * STEP;
    assert.ok(maximumEnergy < 0.5 * physics.ball.mass() * speedBudget ** 2,
      'The collision must not create an explosive impulse beyond the moving grip and gravity.');
  } finally { physics.dispose(); }
});
