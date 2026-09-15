import assert from 'node:assert/strict';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { MODEL_DIMENSIONS as DIM } from '../src/assembly';
import { createPhysics, ROPE_LENGTH, type KendamaPhysics } from '../src/physics';
import { GripMotion } from '../src/grip-motion';
import { SPIKE_DEMO } from '../src/spike-demo';
import tamaProfile from '../src/tama-profile.json';
import { hasKenContact } from './contact-helpers';

function tipInBall(physics: KendamaPhysics) {
  return new Vector3(0, DIM.spikeTipY, 0)
    .applyQuaternion(physics.ken.rotation()).add(physics.ken.translation())
    .sub(physics.ball.translation())
    .applyQuaternion(new Quaternion().copy(physics.ball.rotation()).invert());
}

function assertInserted(physics: KendamaPhysics) {
  const tip = tipInBall(physics);
  assert.ok(tip.y > DIM.ballHoleLipY + 0.004,
    `Spike must enter the physical hole, tip Y=${tip.y}`);
  assert.ok(tip.y < DIM.ballRadius - 0.001, 'The tip must remain inside the ball.');
  const profile = tamaProfile.bore;
  const index = profile.findIndex(([y]) => y / 1000 >= tip.y);
  assert.ok(index > 0, 'The tip must remain within the measured bore depth.');
  const lower = profile[index - 1], upper = profile[index];
  const fraction = (tip.y * 1000 - lower[0]) / (upper[0] - lower[0]);
  const boreRadius = (lower[1] + (upper[1] - lower[1]) * fraction) / 1000;
  assert.ok(Math.hypot(tip.x, tip.z) < boreRadius + 0.0004,
    `Spike must lie inside the measured bore, not through the wood: ${tip.toArray()}`);
  assert.ok(hasKenContact(physics), 'Solid contact must support the ball.');
  assert.ok(physics.ropeDistance() < ROPE_LENGTH - 0.05, 'The string must be slack during spike support.');
  assert.equal(physics.world.impulseJoints.len(), 1);
  assert.equal(physics.ball.isDynamic(), true);
  physics.world.impulseJoints.forEach(joint => assert.equal(joint.contactsEnabled(), true));
}

function replay(physics: KendamaPhysics) {
  physics.reset();
  const start = physics.ball.translation().y;
  let peak = start;
  for (const [x, y, angle] of SPIKE_DEMO) {
    physics.target.set(x, y, 0);
    physics.targetAngle = angle;
    physics.step();
    peak = Math.max(peak, physics.ball.translation().y);
    assert.ok(physics.ropeDistance() <= ROPE_LENGTH + 1e-6);
    assert.equal(physics.world.impulseJoints.len(), 1);
  }
  assert.ok(peak > start + 0.4, 'The ken must loft the ball from its ordinary hanging reset.');
  assertInserted(physics);
  assert.ok(new Vector3().copy(physics.ball.linvel()).length() < 0.03, 'The spiked ball must settle.');
  for (let tick = 0; tick < 240; tick++) {
    physics.step();
    assertInserted(physics);
  }
}

test('the demo lofts the hanging ball and physically inserts the spike into its hole', async () => {
  const physics = await createPhysics();
  try { replay(physics); } finally { physics.dispose(); }
});

test('spike demo repeats after idle, prior spiking, and arbitrary play', async () => {
  const physics = await createPhysics();
  try {
    for (let tick = 0; tick < 600; tick++) physics.step();
    replay(physics);
    replay(physics);
    for (let tick = 0; tick < 240; tick++) {
      physics.target.set(0.2 * Math.sin(tick / 11), 0.45 + 0.2 * Math.cos(tick / 17), 0);
      physics.targetAngle = Math.sin(tick / 23);
      physics.step();
    }
    replay(physics);
  } finally { physics.dispose(); }
});

test('withdrawing the spike lets the supported ball fall freely without a release control', async () => {
  const physics = await createPhysics();
  try {
    replay(physics);
    const height = physics.ball.translation().y;
    const origin = physics.target.clone();
    let separated = false;
    for (let tick = 1; tick <= 36; tick++) {
      physics.target.y = origin.y - 0.15 * Math.min(tick / 12, 1);
      physics.step();
      separated ||= !hasKenContact(physics);
      assert.equal(physics.world.impulseJoints.len(), 1);
    }
    assert.ok(separated, 'Withdrawing support must separate the objects.');
    assert.ok(physics.ball.translation().y < height - 0.05, 'Gravity must make the unsupported ball fall.');
  } finally { physics.dispose(); }
});

test('the solid side blocks centered and off-center spikes when the hole faces away', async () => {
  for (const offset of [-0.008, -0.005, -0.002, 0, 0.002, 0.005, 0.008]) {
    const physics = await createPhysics();
    try {
      physics.ball.setRotation(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI), true);
      physics.ball.setTranslation({ x: offset, y: physics.target.y + DIM.spikeTipY + DIM.ballRadius + 0.02, z: 0 }, true);
      physics.ball.setLinvel({ x: 0, y: -0.2, z: 0 }, true);
      let contact = false;
      for (let tick = 0; tick < 60; tick++) {
        physics.step();
        contact ||= hasKenContact(physics);
        assert.ok(tipInBall(physics).length() > DIM.ballRadius - 0.0015,
          `The spike must not pass through the solid shell at offset ${offset}, tick ${tick}.`);
      }
      assert.ok(contact, 'The closed side must physically collide with the spike.');
    } finally { physics.dispose(); }
  }
});

test('spike landing tolerates a small human alignment error', async () => {
  for (const offset of [-0.002, 0.002]) {
    const physics = await createPhysics();
    try {
      for (let tick = 0; tick < SPIKE_DEMO.length; tick++) {
        const [x, y, angle] = SPIKE_DEMO[tick];
        const approach = Math.max(0, Math.min(1, (tick - 54) / 24));
        physics.target.set(x + offset * approach, y, 0);
        physics.targetAngle = angle;
        physics.step();
      }
      assertInserted(physics);
    } finally { physics.dispose(); }
  }
});


test('a spiked ball remains supported during very slow vertical pointer movement', async () => {
  const physics = await createPhysics();
  try {
    replay(physics);
    const grip = new GripMotion();
    grip.reset(physics.target, physics.targetAngle);
    const origin = physics.target.y;
    for (const endpoint of [0.02, -0.02, 0]) {
      const start = grip.target.y - origin;
      const ticks = Math.round(Math.abs(endpoint - start) / 0.005 * 120);
      for (let tick = 1; tick <= ticks; tick++) {
        if (tick % 8 === 0) {
          const ideal = start + (endpoint - start) * tick / ticks;
          grip.target.y = origin + Math.round(ideal / 0.001333) * 0.001333;
        }
        grip.advance(1 / 120);
        physics.target.copy(grip.position);
        physics.step();
        assertInserted(physics);
      }
    }
  } finally { physics.dispose(); }
});
