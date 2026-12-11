import assert from 'node:assert/strict';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { createPhysics, ROPE_LENGTH, STEP } from '../src/physics';
import { PHYSICS_UNITS_PER_METER } from '../src/physics-units';
import { GripMotion } from '../src/grip-motion';
import { SPATIAL_SPIKE_DEMO, SPIKE_DEMO } from '../src/spike-demo';
import { MODEL_DIMENSIONS as DIM } from '../src/assembly';
import { hasKenContact } from './contact-helpers';

for (const spatial of [true, false]) {
  test(`fast reversals on a seated spike in ${spatial ? '3D' : 'plane'} retain support and allow withdrawal`, async () => {
    const physics = await createPhysics();
    try {
      physics.setSpatialMode(spatial);
      const demo = spatial ? SPATIAL_SPIKE_DEMO : SPIKE_DEMO.map(([x, y, angle]) => [x, y, 0, angle]);
      for (const [x, y, z, angle] of demo) {
        physics.target.set(x, y, z);
        physics.targetAngle = angle;
        physics.step();
      }
      const grip = new GripMotion();
      grip.reset(physics.target, physics.targetAngle);
      let contacts = 0, intervals = 0;
      for (let tick = 0; tick < 120; tick++) {
        const sign = tick % 6 < 3 ? 1 : -1;
        grip.target.copy(physics.target);
        grip.target.x += sign * 0.2;
        grip.target.y += tick % 2 === 0 ? 0.15 : -0.15;
        grip.targetAngle = physics.targetAngle + sign * 2;
        grip.advance(STEP);
        physics.target.copy(grip.position);
        physics.targetAngle = grip.angle;
        physics.step();
        const tip = new Vector3(0, DIM.spikeTipY, 0).applyQuaternion(physics.ken.rotation())
          .add(physics.ken.translation()).sub(physics.ball.translation())
          .applyQuaternion(new Quaternion().copy(physics.ball.rotation()).invert());
        assert.ok(tip.y > 0 && tip.y < DIM.ballRadius && Math.hypot(tip.x, tip.z) < 0.006);
        assert.ok(physics.ball.raw.isCcdEnabled());
        assert.equal(physics.world.maxCcdSubsteps, 4);
        contacts += Number(physics.lastStepHadKenContact);
        intervals += physics.lastSubsteps;
      }
      assert.ok(contacts >= 110, `Only ${contacts} ticks with solid contact`);
      assert.ok(intervals < 120 * 5, `Unexpected repeated collision solves: ${intervals}`);
      for (let i = 0; i < 12; i++) {
        physics.target.y -= 0.0125;
        physics.step();
      }
      assert.ok(!physics.touchingKen());
      assert.ok(physics.ball.linvel().y < -0.5);
    } finally { physics.dispose(); }
  });
}

test('continuous reversing drags can carry the spiked ball without losing support', async () => {
  const physics = await createPhysics();
  try {
    physics.setSpatialMode(true);
    for (const [x, y, z, angle] of SPATIAL_SPIKE_DEMO) {
      physics.target.set(x, y, z);
      physics.targetAngle = angle;
      physics.step();
    }
    const grip = new GripMotion();
    grip.reset(physics.target, physics.targetAngle);
    const origin = physics.target.clone();
    let supported = 0;
    for (let tick = 0; tick < 360; tick++) {
      const time = tick * STEP;
      grip.target.set(origin.x + 0.12 * Math.sin(2 * Math.PI * time),
        origin.y + 0.08 * Math.sin(1.5 * Math.PI * time), origin.z);
      grip.advance(STEP);
      physics.target.copy(grip.position);
      physics.step();
      const collisionPosition = new Vector3().copy(physics.ballCollider.translation())
        .divideScalar(PHYSICS_UNITS_PER_METER);
      assert.ok(collisionPosition.distanceTo(physics.ball.translation()) < 1e-6,
        'Collision queries must see the ball at its restored world position after each tick.');
      supported += Number(hasKenContact(physics));
      assert.ok(physics.ropeDistance() < ROPE_LENGTH - 0.1,
        'The ball should travel on the spike with a slack string.');
      const relative = new Vector3().copy(physics.ball.translation()).sub(physics.ken.translation());
      assert.ok(relative.y > 0.045 && relative.y < 0.06 && Math.hypot(relative.x, relative.z) < 0.01,
        'A carried ball must stay above the ken rather than being clamped behind a moving spike.');
    }
    assert.ok(supported >= 350, `This stress case must retain support, not become a cheap free-flight shake: ${supported}`);
  } finally { physics.dispose(); }
});

test('taking over a spike landing supports a fast lift, survives shaking, and still resets freely', async () => {
  const physics = await createPhysics();
  try {
    physics.setSpatialMode(true);
    for (const [x, y, z, angle] of SPATIAL_SPIKE_DEMO) {
      physics.target.set(x, y, z);
      physics.targetAngle = angle;
      physics.step();
    }
    assert.ok(hasKenContact(physics), 'Start the stress input with a physically supported spike landing.');
    const grip = new GripMotion();
    grip.reset(physics.target, physics.targetAngle);
    const origin = physics.target.clone();
    const ballOffset = new Vector3().copy(physics.ball.translation()).sub(physics.ken.translation());
    for (let tick = 0; tick < 360; tick++) {
      const event = Math.floor(tick / 11);
      grip.target.set(origin.x + 0.3 * Math.sin(event * 2.41),
        origin.y + 0.25 * Math.cos(event * 1.17), origin.z);
      grip.advance(STEP);
      physics.target.copy(grip.position);
      physics.step();
      if (tick < 7) {
        const offset = new Vector3().copy(physics.ball.translation()).sub(physics.ken.translation());
        assert.ok(offset.distanceTo(ballOffset) < 0.002,
          'A ball carried upward on the spike must not be clamped behind the moving ken or penetrate it.');
        assert.ok(hasKenContact(physics));
      }
      assert.ok(physics.ropeDistance() <= ROPE_LENGTH + 1e-6);
      assert.ok([...Object.values(physics.ball.translation()), ...Object.values(physics.ball.linvel()),
        ...Object.values(physics.ball.angvel())].every(Number.isFinite));
      assert.ok(new Vector3().copy(physics.ken.translation()).distanceTo(physics.target) < 1e-6);
    }
    // A new reset/demo must not inherit stale collision choices from the shake.
    physics.reset();
    const reset = new Vector3().copy(physics.ball.translation());
    for (let tick = 0; tick < 120; tick++) physics.step();
    assert.ok(new Vector3().copy(physics.ball.translation()).distanceTo(reset) < 0.00001);
    for (const [x, y, z, angle] of SPATIAL_SPIKE_DEMO) {
      physics.target.set(x, y, z);
      physics.targetAngle = angle;
      physics.step();
    }
    const tip = new Vector3(0, DIM.spikeTipY, 0).applyQuaternion(physics.ken.rotation())
      .add(physics.ken.translation()).sub(physics.ball.translation())
      .applyQuaternion(new Quaternion().copy(physics.ball.rotation()).invert());
    assert.ok(tip.y > DIM.ballHoleLipY + 0.004 && tip.y < DIM.ballRadius - 0.001);
    assert.ok(hasKenContact(physics), 'The next demo must restore all surfaces needed for a real spike landing.');
    assert.equal(physics.world.impulseJoints.len(), 1);
    assert.equal(physics.ball.isDynamic(), true);
  } finally { physics.dispose(); }
});
