import assert from 'node:assert/strict';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { MODEL_DIMENSIONS as DIM } from '../src/assembly';
import { createPhysics, ROPE_LENGTH, STEP, type KendamaPhysics } from '../src/physics';
import { MAX_GRIP_SPEED, MAX_GRIP_ANGULAR_SPEED, MAX_GRIP_ACCELERATION } from '../src/grip-motion';
import { SPIKE_DEMO, SPATIAL_SPIKE_DEMO } from '../src/spike-demo';
import bore from '../src/tama-profile.json';
import { hasKenContact } from './contact-helpers';

for (const [mode, path] of [
  ['spatial', SPATIAL_SPIKE_DEMO],
  ['plane', SPIKE_DEMO.map(([x, y, roll]) => [x, y, 0, roll] as const)],
] as const) {
  test(`the ${mode} demonstration stays within player speed, acceleration, and rotation limits`, () => {
    const previousVelocity = new Vector3();
    let previous = [0, 0.45, 0, 0];
    for (const current of path) {
      const velocity = new Vector3(current[0] - previous[0], current[1] - previous[1], current[2] - previous[2])
        .divideScalar(STEP);
      assert.ok(velocity.length() <= MAX_GRIP_SPEED + 1e-8,
        'The demo must not require a faster hand than player controls allow.');
      assert.ok(velocity.distanceTo(previousVelocity) / STEP <= MAX_GRIP_ACCELERATION + 1e-7,
        'The lift and clearance reversal must stay within the same hand acceleration as play.');
      assert.ok(Math.abs(current[3] - previous[3]) / STEP <= MAX_GRIP_ANGULAR_SPEED);
      previous = [...current];
      previousVelocity.copy(velocity);
    }
    assert.ok(previousVelocity.length() / STEP <= MAX_GRIP_ACCELERATION,
      'Ending the replay must not require an instantaneous hand stop.');
  });
}

function assertSpiked(physics: KendamaPhysics) {
  const tip = new Vector3(0, DIM.spikeTipY, 0).applyQuaternion(physics.ken.rotation())
    .add(physics.ken.translation()).sub(physics.ball.translation())
    .applyQuaternion(new Quaternion().copy(physics.ball.rotation()).invert());
  assert.ok(tip.y > DIM.ballHoleLipY + 0.004 && tip.y < bore.bore.at(-1)![0] / 1000,
    'The spike must enter the measured hole to support the ball.');
  const index = bore.bore.findIndex(([y]) => y / 1000 >= tip.y);
  assert.ok(index > 0);
  const lower = bore.bore[index - 1], upper = bore.bore[index];
  const radius = (lower[1] + (upper[1] - lower[1]) * (tip.y * 1000 - lower[0]) / (upper[0] - lower[0])) / 1000;
  assert.ok(Math.hypot(tip.x, tip.z) < radius + 0.0004, 'The tip must be inside the opening in both horizontal axes.');
  assert.ok(hasKenContact(physics));
  assert.ok(physics.ropeDistance() < ROPE_LENGTH - 0.05, 'Support must come from contact while the string is slack.');
  assert.equal(physics.spatial, true);
  assert.equal(physics.ball.isDynamic(), true);
  assert.equal(physics.world.impulseJoints.len(), 1);
  physics.world.impulseJoints.forEach(joint => assert.equal(joint.contactsEnabled(), true));
}

function replay(physics: KendamaPhysics, xError = 0, zError = 0) {
  physics.reset();
  const start = physics.ball.translation().y;
  let peak = start;
  for (let tick = 0; tick < SPATIAL_SPIKE_DEMO.length; tick++) {
    const [x, y, z, roll] = SPATIAL_SPIKE_DEMO[tick];
    const approach = Math.max(0, Math.min(1, (tick - 53) / 24));
    physics.target.set(x + xError * approach, y, z + zError * approach);
    physics.targetAngle = roll;
    physics.step();
    peak = Math.max(peak, physics.ball.translation().y);
    assert.ok(physics.ropeDistance() <= ROPE_LENGTH + 1e-6);
    assert.equal(physics.world.impulseJoints.len(), 1);
  }
  assert.ok(peak > start + 0.4, 'The grip must physically toss the ball from its stationary hanging reset.');
  assertSpiked(physics);
  assert.ok(new Vector3().copy(physics.ball.linvel()).length() < 0.03);
  for (let tick = 0; tick < 240; tick++) {
    physics.step();
    assertSpiked(physics);
  }
}

function withdraw(physics: KendamaPhysics) {
  const origin = physics.target.y;
  const height = physics.ball.translation().y;
  let separated = false;
  for (let tick = 1; tick <= 36; tick++) {
    physics.target.y = origin - 0.15 * Math.min(tick / 12, 1);
    physics.step();
    separated ||= !hasKenContact(physics);
  }
  assert.ok(separated, 'The 3D demonstration must not create a sticking attachment.');
  assert.ok(physics.ball.translation().y < height - 0.05);
}

test('the full 3D demo physically spikes the freely tumbling ball and permits withdrawal', async () => {
  const physics = await createPhysics();
  try {
    physics.setSpatialMode(true);
    replay(physics);
    withdraw(physics);
  } finally { physics.dispose(); }
});

test('the full 3D spike replay repeats after arbitrary spatial motion and an earlier catch', async () => {
  const physics = await createPhysics();
  try {
    physics.setSpatialMode(true);
    for (let tick = 0; tick < 240; tick++) {
      physics.target.set(0.18 * Math.sin(tick / 19), 0.5 + 0.14 * Math.cos(tick / 23), 0.16 * Math.sin(tick / 31));
      physics.targetPitch = 0.6 * Math.sin(tick / 25);
      physics.targetYaw = 0.5 * Math.cos(tick / 17);
      physics.step();
    }
    replay(physics);
    replay(physics);
  } finally { physics.dispose(); }
});

test('the full 3D spike landing tolerates small lateral and depth alignment errors', async () => {
  for (const [xError, zError] of [[-0.002, 0], [0.002, 0], [0, -0.002], [0, 0.002], [-0.002, -0.002], [0.002, 0.002]]) {
    const physics = await createPhysics();
    try {
      physics.setSpatialMode(true);
      replay(physics, xError, zError);
      withdraw(physics);
    } finally { physics.dispose(); }
  }
});
